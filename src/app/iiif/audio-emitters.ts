import {
  type AudioEngineV2,
  CreateAudioEngineAsync,
  CreateSoundAsync,
  type IStaticSoundOptions,
  type Scene,
  SoundState,
  type StaticSound,
  type StaticSoundBuffer,
  Vector3,
} from '@babylonjs/core';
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
const SPOT_OUTER_VOLUME = 0;
/** Degrees over which SpotAudio fades out at the edge of its cone */
const SPOT_FADE_DEGREES = 10;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

let audioEngine: Promise<AudioEngineV2> | undefined;
let listenerScene: Scene | undefined;

/**
 * The audio engine of IIIF scenes (Babylon's AudioEngineV2), created on first use. Its listener
 * follows the scene's active camera. Until the user interacts with the page, the browser keeps it
 * locked and Babylon shows its unmute button; a click anywhere unlocks it.
 */
const audioEngineFor = async (scene: Scene): Promise<AudioEngineV2> => {
  audioEngine ??= CreateAudioEngineAsync();
  const engine = await audioEngine;
  if (listenerScene !== scene) {
    listenerScene = scene;
    engine.listener.attach(scene.activeCamera);
    scene.onActiveCameraChanged.add(() => {
      if (listenerScene === scene) engine.listener.attach(scene.activeCamera);
    });
  }
  return engine;
};

/** Loads and decodes an audio file; throws with the reason if it cannot be played. */
const loadAudioBuffer = async (engine: AudioEngineV2, url: string): Promise<StaticSoundBuffer> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  try {
    return await engine.createSoundBufferAsync(await response.arrayBuffer());
  } catch {
    throw new Error('the file is no audio format the browser can play');
  }
};

/** The spatial options of point and spot audio (Babylon space). */
const spatialOptions = (
  item: IIIFAudioItem,
  options: AudioEmitterOptions,
): Partial<IStaticSoundOptions> => {
  if (item.kind === 'ambient') return {};
  const position = options.position ?? Vector3.Zero();
  const spatial: Partial<IStaticSoundOptions> = {
    spatialEnabled: true,
    spatialPosition: position.clone(),
    spatialDistanceModel: 'inverse',
    spatialMinDistance: 1,
    spatialRolloffFactor: 1,
  };
  if (item.kind !== 'spot') return spatial;
  // The cone points from the emitter to lookAt (by default along +z); `angle` is its half angle.
  const direction =
    options.lookAt && !options.lookAt.equalsWithEpsilon(position)
      ? options.lookAt.subtract(position).normalize()
      : Vector3.Forward();
  const cone = 2 * Math.min(Math.max(item.angle ?? 90, 0), 180);
  return {
    ...spatial,
    spatialOrientation: direction,
    spatialConeInnerAngle: radians(cone),
    spatialConeOuterAngle: radians(Math.min(cone + SPOT_FADE_DEGREES, 360)),
    spatialConeOuterVolume: SPOT_OUTER_VOLUME,
  };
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
 * Browsers only play audio after the user interacted with the page: until then, audio that should
 * play waits (Babylon shows its unmute button), and starts once the page is clicked.
 */
export const createAudioEmitter = (
  item: IIIFAudioItem,
  scene: Scene,
  options: AudioEmitterOptions,
): AudioEmitter => {
  const volume = Math.min(Math.max(item.volume ?? 1, 0), 1);
  let hidden = !!item.hidden;
  let wanted = options.autoplay;
  let disposed = false;
  let engine: AudioEngineV2 | undefined;
  let sound: StaticSound | undefined;
  let length: number | undefined;
  /** where to play from once loaded or unlocked, and when that was asked (ms) */
  let pending: { offset: number; at: number } | undefined;
  /** counts requests to play, so a play that waited for the unlock is dropped if overtaken */
  let request = 0;

  const isPlaying = () =>
    sound?.state === SoundState.Started || sound?.state === SoundState.Starting;
  const isPaused = () => sound?.state === SoundState.Paused;

  /** Plays once the browser allows audio (at once if it already does). */
  const whenUnlocked = (play: () => void) => {
    const ticket = ++request;
    if (!engine) return;
    void engine.unlockAsync().then(() => {
      if (!disposed && wanted && ticket === request) play();
    });
  };

  const play = () => {
    if (!sound || isPlaying()) return;
    if (isPaused()) sound.resume();
    else sound.play();
  };

  /** Plays from `offset` seconds, asked at `at` (time spent waiting for the unlock is added). */
  const playFrom = (offset: number, at: number) => {
    if (!sound) return;
    if (isPlaying() || isPaused()) sound.stop();
    const waited = (performance.now() - at) / 1000;
    sound.play({ startOffset: Math.max(offset + waited, 0) });
  };

  const onLoaded = () => {
    if (!wanted) return;
    const from = pending;
    pending = undefined;
    whenUnlocked(() => (from ? playFrom(from.offset, from.at) : play()));
  };

  audioEngineFor(scene)
    .then(async created => {
      engine = created;
      const buffer = await loadAudioBuffer(created, item.source.id);
      if (disposed) return;
      length = buffer.duration;
      const loaded = await CreateSoundAsync(
        item.annotationId,
        buffer,
        {
          autoplay: false,
          loop: item.timeMode === 'loop',
          volume: hidden ? 0 : volume,
          ...spatialOptions(item, options),
        },
        created,
      );
      if (disposed) {
        loaded.dispose();
        return;
      }
      sound = loaded;
      onLoaded();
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
      // A click started it: the browser allows audio now.
      if (sound) whenUnlocked(play);
    },
    stop: () => {
      wanted = false;
      request++;
      if (isPlaying()) sound?.pause();
    },
    reset: () => {
      wanted = false;
      request++;
      pending = undefined;
      if (isPlaying() || isPaused()) sound?.stop();
    },
    seek: (offset, playing) => {
      wanted = playing;
      const at = performance.now();
      if (!sound) {
        pending = { offset, at };
        return;
      }
      if (playing) {
        whenUnlocked(() => playFrom(offset, at));
      } else {
        request++;
        if (isPlaying() || isPaused()) sound.stop();
      }
    },
    setHidden: value => {
      hidden = value;
      if (sound) sound.volume = hidden ? 0 : volume;
    },
    length: () => length,
    dispose: () => {
      disposed = true;
      request++;
      sound?.dispose();
    },
  };
};
