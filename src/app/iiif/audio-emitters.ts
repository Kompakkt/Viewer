import { Engine, type Scene, Sound, TransformNode, Vector3 } from '@babylonjs/core';
import type { IIIFAudioItem } from './model';

/** An audio emitter as played in the scene. */
export interface AudioEmitter {
  annotationId: string;
  /** plays from where it was stopped, or from its beginning */
  start: () => void;
  /** pauses where it is */
  stop: () => void;
  /** stops and returns to the beginning */
  reset: () => void;
  /**
   * Jumps to `offset` seconds and plays on from there, or stays silent there (a timeline);
   * before the audio is loaded, it plays from there once loaded if `playing`.
   */
  seek: (offset: number, playing: boolean) => void;
  /** hidden audio keeps its position in time but is not heard */
  setHidden: (hidden: boolean) => void;
  /** length in seconds of the decoded audio; undefined until it is loaded */
  length: () => number | undefined;
  dispose: () => void;
}

export interface AudioEmitterOptions {
  /** the emitter's position (Babylon space); undefined for AmbientAudio */
  position?: Vector3;
  /** SpotAudio: the point it is directed at (Babylon space) */
  lookAt?: Vector3;
  /** play as soon as the audio is loaded (and the browser allows it) */
  autoplay: boolean;
}

/** SpotAudio is heard with this share of its volume outside its cone. */
const SPOT_OUTER_GAIN = 0;
/** Degrees over which SpotAudio fades out at the edge of its cone */
const SPOT_FADE_DEGREES = 10;

/** Loads and decodes an audio file; throws with the reason if it cannot be played. */
const loadAudioBuffer = async (url: string): Promise<AudioBuffer> => {
  const context = Engine.audioEngine?.audioContext;
  if (!context) throw new Error('audio is not available in this browser');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  try {
    return await context.decodeAudioData(await response.arrayBuffer());
  } catch {
    throw new Error('the file is no audio format the browser can play');
  }
};

/**
 * Creates an audio emitter (IIIF AmbientAudio, PointAudio or SpotAudio). Ambient audio is heard
 * the same everywhere; point and spot audio come from their position and get quieter with the
 * distance to the camera (the listener), spot audio only within its cone (`angle` is its half
 * angle, as for a SpotLight). `timeMode: "loop"` repeats the audio, otherwise it plays once.
 *
 * The audio is loaded in the background; until then, actions only change what happens once it is
 * loaded. Audio that cannot be loaded or decoded stays silent, with a warning in the console.
 * A timeline places audio with `seek`.
 *
 * Browsers only play audio after the user interacted with the page: until then, Babylon shows its
 * unmute button, and audio started by a click (e.g. an interaction) unlocks it.
 */
export const createAudioEmitter = (
  item: IIIFAudioItem,
  scene: Scene,
  options: AudioEmitterOptions,
): AudioEmitter => {
  const spatial = item.kind !== 'ambient';
  const volume = Math.min(Math.max(item.volume ?? 1, 0), 1);
  let hidden = !!item.hidden;
  let wanted = options.autoplay;
  let paused = false;
  let disposed = false;
  let sound: Sound | undefined;
  let length: number | undefined;
  let node: TransformNode | undefined;
  let pendingOffset: number | undefined;

  const play = () => {
    if (!sound || sound.isPlaying) return;
    paused = false;
    sound.play();
  };

  const playFrom = (offset: number) => {
    if (!sound) return;
    if (sound.isPlaying || paused) sound.stop();
    paused = false;
    sound.play(0, Math.max(offset, 0));
  };

  const createSound = (buffer: AudioBuffer) => {
    // Babylon prepares the sound asynchronously, also from a decoded buffer.
    const onReady = () => {
      if (!wanted) return;
      if (pendingOffset !== undefined) playFrom(pendingOffset);
      else play();
      pendingOffset = undefined;
    };
    const created = new Sound(item.annotationId, buffer, scene, onReady, {
      autoplay: false,
      loop: item.timeMode === 'loop',
      volume: hidden ? 0 : volume,
      spatialSound: spatial,
      distanceModel: 'inverse',
      refDistance: 1,
      rolloffFactor: 1,
    });
    created.onEndedObservable.add(() => {
      paused = false;
      wanted = false;
    });
    if (spatial) {
      const position = options.position ?? Vector3.Zero();
      if (item.kind === 'spot') {
        // The cone points along the local +z axis of a node at the emitter, turned to lookAt.
        node = new TransformNode(`${item.annotationId}-audio`, scene);
        node.position.copyFrom(position);
        if (options.lookAt && !options.lookAt.equalsWithEpsilon(position)) {
          node.lookAt(options.lookAt);
        }
        node.computeWorldMatrix(true);
        created.attachToMesh(node);
        created.setLocalDirectionToMesh(Vector3.Forward());
        const cone = 2 * Math.min(Math.max(item.angle ?? 90, 0), 180);
        created.setDirectionalCone(cone, Math.min(cone + SPOT_FADE_DEGREES, 360), SPOT_OUTER_GAIN);
      } else {
        created.setPosition(position);
      }
    }
    return created;
  };

  loadAudioBuffer(item.source.id)
    .then(buffer => {
      if (disposed) return;
      length = buffer.duration;
      sound = createSound(buffer);
    })
    .catch((error: unknown) => {
      if (disposed) return;
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(
        `[IIIF] Audio ${item.annotationId} could not be loaded from ${item.source.id} and stays silent: ${reason}`,
      );
    });

  return {
    annotationId: item.annotationId,
    start: () => {
      wanted = true;
      // A click started it: the browser now allows audio.
      Engine.audioEngine?.unlock();
      if (sound?.isReady()) play();
    },
    stop: () => {
      wanted = false;
      if (sound?.isPlaying) {
        sound.pause();
        paused = true;
      }
    },
    reset: () => {
      wanted = false;
      if (sound && (sound.isPlaying || paused)) sound.stop();
      paused = false;
    },
    seek: (offset, playing) => {
      wanted = playing;
      if (!sound?.isReady()) {
        pendingOffset = offset;
        return;
      }
      if (playing) {
        Engine.audioEngine?.unlock();
        playFrom(offset);
      } else {
        if (sound.isPlaying || paused) sound.stop();
        paused = false;
      }
    },
    setHidden: value => {
      hidden = value;
      sound?.setVolume(hidden ? 0 : volume);
    },
    length: () => length,
    dispose: () => {
      disposed = true;
      sound?.dispose();
      node?.dispose();
    },
  };
};
