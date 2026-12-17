import { type AudioEngineV2, type IStaticSoundOptions, Vector3 } from '@babylonjs/core';
import { createAudioClip } from '../services/audio/audio-clip';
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
 * It plays on an audio clip (see createAudioClip): loading, waiting for the browser to allow audio
 * and seeking are handled there. Audio that cannot be loaded stays silent, with a warning in the
 * console. A timeline places audio with `seek`.
 *
 * `audioEngine` is the engine to play it with (see AudioEngineService).
 */
export const createAudioEmitter = (
  item: IIIFAudioItem,
  audioEngine: Promise<AudioEngineV2>,
  options: AudioEmitterOptions,
): AudioEmitter => {
  const clip = createAudioClip({ url: item.source.id, name: item.annotationId }, audioEngine, {
    autoplay: options.autoplay,
    loop: item.timeMode === 'loop',
    volume: Math.min(Math.max(item.volume ?? 1, 0), 1),
    spatial: spatialOptions(item, options),
  });
  clip.setHidden(!!item.hidden);
  clip.onStateChange(state => {
    if (state.status !== 'failed') return;
    console.warn(
      `[IIIF] Audio ${item.annotationId} could not be loaded from ${item.source.id} and stays silent: ${state.reason}`,
    );
  });
  return {
    annotationId: item.annotationId,
    start: () => clip.play(),
    stop: () => clip.pause(),
    reset: () => clip.stop(),
    seek: (offset, playing) => clip.seek(offset, playing),
    setHidden: hidden => clip.setHidden(hidden),
    length: () => clip.length(),
    dispose: () => clip.dispose(),
  };
};
