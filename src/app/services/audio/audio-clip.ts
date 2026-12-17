import type {
  AudioEngineV2,
  IStaticSoundOptions,
  StaticSound,
  StaticSoundBuffer,
} from '@babylonjs/core';
import { CreateSoundAsync } from '@babylonjs/core/AudioV2/abstractAudio/audioEngineV2';
import { SoundState } from '@babylonjs/core/AudioV2/soundState';

/** Where a clip's audio comes from; `name` is shown to the user and used in messages. */
export type AudioClipSource = { url: string; name: string };

export interface AudioClipOptions {
  /** play as soon as loaded (and the browser allows audio) */
  autoplay?: boolean;
  loop?: boolean;
  /** 0..1, default 1 */
  volume?: number;
  /** spatial options for CreateSoundAsync (IIIF point and spot audio) */
  spatial?: Partial<IStaticSoundOptions>;
  /** enable Babylon's analyzer (the spectrogram of audio entities) */
  analyzer?: boolean;
  /** sample rate of the engine's AudioContext, reported by the analyzer */
  sampleRate?: number;
}

export type AudioClipState =
  | { status: 'loading' }
  | { status: 'ready' }
  | { status: 'failed'; reason: string };

/** What the spectrogram reads from a clip. */
export interface AudioClipAnalyzer {
  frequencyBinCount: number;
  sampleRate: number;
  getByteFrequencyData(target: Uint8Array): void;
}

export interface AudioClip {
  readonly name: string;
  state(): AudioClipState;
  /** calls `listener` on every state change; returns a function that unsubscribes */
  onStateChange(listener: (state: AudioClipState) => void): () => void;
  /** plays from where it was paused, or from the beginning */
  play(): void;
  /** pauses where it is */
  pause(): void;
  /** stops and returns to the beginning */
  stop(): void;
  /**
   * Jumps to `offset` seconds and plays on from there, or stays silent there. Before the audio is
   * loaded it plays from there once loaded if `playing`.
   */
  seek(offset: number, playing: boolean): void;
  /** seconds into the audio (within its length when looping); 0 until loaded */
  position(): number;
  isPlaying(): boolean;
  setVolume(volume: number): void;
  /** hidden audio keeps its place in time but is not heard */
  setHidden(hidden: boolean): void;
  /** 1 = normal speed and pitch */
  setPlaybackRate(rate: number): void;
  /** length in seconds of the decoded audio; undefined until loaded */
  length(): number | undefined;
  /** the analyzer when `options.analyzer` is set and the clip is loaded */
  analyzer(): AudioClipAnalyzer | undefined;
  dispose(): void;
}

/** What a clip needs from the outside; tests pass fakes. */
export interface AudioClipDeps {
  fetch: (url: string) => Promise<Response>;
  createSound: (
    name: string,
    buffer: StaticSoundBuffer,
    options: Partial<IStaticSoundOptions>,
    engine: AudioEngineV2,
  ) => Promise<StaticSound>;
  /** milliseconds, for the time spent waiting for the unlock */
  now: () => number;
}

const defaultDeps: AudioClipDeps = {
  fetch: url => fetch(url),
  createSound: (name, buffer, options, engine) => CreateSoundAsync(name, buffer, options, engine),
  now: () => performance.now(),
};

/** Analyzer settings, used for the creation options and to sync Babylon's analyzer wrapper. */
const ANALYZER = { fftSize: 4096 as const, smoothing: 0.8, minDecibels: -90, maxDecibels: -20 };

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);

/** Loads and decodes an audio file; throws with a readable reason if it cannot be played. */
const loadBuffer = async (
  deps: AudioClipDeps,
  engine: AudioEngineV2,
  url: string,
): Promise<StaticSoundBuffer> => {
  const response = await deps.fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  const data = await response.arrayBuffer();
  try {
    return await engine.createSoundBufferAsync(data);
  } catch {
    throw new Error('the file is no audio format the browser can play');
  }
};

/**
 * One sound on the shared audio engine (see AudioEngineService). The audio is loaded in the
 * background; until then, actions only change what happens once it is loaded. Browsers play audio
 * only after the user interacted with the page: a play waits for that (Babylon shows its unmute
 * button), a later request overtakes a waiting one, and the waiting time is added to the offset.
 */
export const createAudioClip = (
  source: AudioClipSource,
  audioEngine: Promise<AudioEngineV2>,
  options: AudioClipOptions = {},
  deps: AudioClipDeps = defaultDeps,
): AudioClip => {
  let volume = clamp01(options.volume ?? 1);
  let hidden = false;
  let rate = 1;
  let wanted = !!options.autoplay;
  let disposed = false;
  let engine: AudioEngineV2 | undefined;
  let sound: StaticSound | undefined;
  let length: number | undefined;
  let state: AudioClipState = { status: 'loading' };
  const stateListeners = new Set<(state: AudioClipState) => void>();
  /** where to play from, and when that was asked (ms); set until that play ran or was overtaken */
  let pending: { offset: number; at: number } | undefined;
  /** counts requests to play, so a play that waited for the unlock is dropped if overtaken */
  let request = 0;
  /** where a silent seek or pause left the clip; the next play starts here */
  let resumeAt: number | undefined;

  const setState = (next: AudioClipState) => {
    state = next;
    stateListeners.forEach(listener => listener(next));
  };
  const isPlaying = () =>
    sound?.state === SoundState.Started || sound?.state === SoundState.Starting;
  const isPaused = () => sound?.state === SoundState.Paused;

  /** Runs `play` once the browser allows audio (at once if it already does). */
  const whenUnlocked = (play: () => void) => {
    const ticket = ++request;
    if (!engine) return;
    void engine
      .unlockAsync()
      .then(() => {
        if (!disposed && wanted && ticket === request) play();
      })
      .catch(() => undefined);
  };

  /** Runs the pending seek-play, or resumes. */
  const runPending = () => {
    const from = pending;
    pending = undefined;
    resumeAt = undefined;
    if (from) playFrom(from.offset, from.at);
    else resumeOrPlay();
  };

  /** Starts what is wanted: from a pending offset, from where a silent seek left off, or resumes. */
  const begin = () => {
    if (!pending && resumeAt !== undefined && !isPaused()) {
      pending = { offset: resumeAt, at: deps.now() };
    }
    whenUnlocked(runPending);
  };

  const resumeOrPlay = () => {
    if (!sound || isPlaying()) return;
    if (isPaused()) sound.resume();
    else sound.play();
  };

  /** Plays from `offset` seconds, asked at `at` (the time spent waiting is added). */
  const playFrom = (offset: number, at: number) => {
    if (!sound) return;
    if (isPlaying() || isPaused()) sound.stop();
    const waited = ((deps.now() - at) / 1000) * rate;
    sound.play({ startOffset: Math.max(offset + waited, 0) });
  };

  audioEngine
    .then(async created => {
      engine = created;
      const buffer = await loadBuffer(deps, created, source.url);
      if (disposed) return;
      length = buffer.duration;
      const loaded = await deps.createSound(
        source.name,
        buffer,
        {
          ...options.spatial,
          autoplay: false,
          loop: !!options.loop,
          volume: hidden ? 0 : volume,
          ...(options.analyzer
            ? {
                analyzerEnabled: true,
                analyzerFFTSize: ANALYZER.fftSize,
                analyzerSmoothing: ANALYZER.smoothing,
                analyzerMinDecibels: ANALYZER.minDecibels,
                analyzerMaxDecibels: ANALYZER.maxDecibels,
              }
            : {}),
        },
        created,
      );
      if (disposed) {
        loaded.dispose();
        return;
      }
      sound = loaded;
      if (options.analyzer) {
        // Babylon creates the sound's `analyzer` wrapper lazily with its own defaults (fftSize 2048)
        // and does not learn the creation options, so its frequencyBinCount would be too small.
        // Setting the same values keeps wrapper and analyzer node in sync.
        Object.assign(sound.analyzer, ANALYZER);
      }
      sound.volume = hidden ? 0 : volume;
      sound.playbackRate = rate;
      setState({ status: 'ready' });
      if (!wanted) {
        pending = undefined;
        return;
      }
      begin();
    })
    .catch((error: unknown) => {
      if (disposed) return;
      setState({
        status: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      });
    });

  return {
    name: source.name,
    state: () => state,
    onStateChange: listener => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    play: () => {
      wanted = true;
      // a seek-play that still waits keeps its offset
      if (sound && !pending) begin();
    },
    pause: () => {
      wanted = false;
      request++;
      if (pending) {
        resumeAt = pending.offset;
        pending = undefined;
      }
      if (isPlaying()) sound?.pause();
    },
    stop: () => {
      wanted = false;
      request++;
      pending = undefined;
      resumeAt = undefined;
      if (isPlaying() || isPaused()) sound?.stop();
    },
    seek: (offset, playing) => {
      wanted = playing;
      if (playing) {
        pending = { offset, at: deps.now() };
        if (sound) whenUnlocked(runPending);
      } else {
        request++;
        pending = undefined;
        resumeAt = offset;
        if (isPlaying() || isPaused()) sound?.stop();
      }
    },
    position: () => {
      if (!sound || !length) return resumeAt ?? pending?.offset ?? 0;
      if (!isPlaying()) {
        const silent = resumeAt ?? pending?.offset;
        if (silent !== undefined) return options.loop ? silent % length : Math.min(silent, length);
      }
      return options.loop ? sound.currentTime % length : Math.min(sound.currentTime, length);
    },
    isPlaying,
    setVolume: value => {
      volume = clamp01(value);
      if (sound) sound.volume = hidden ? 0 : volume;
    },
    setHidden: value => {
      hidden = value;
      if (sound) sound.volume = hidden ? 0 : volume;
    },
    setPlaybackRate: value => {
      rate = value > 0 ? value : 1;
      if (sound) sound.playbackRate = rate;
    },
    length: () => length,
    analyzer: () => {
      if (!options.analyzer || !sound) return undefined;
      const analyzer = sound.analyzer;
      return {
        frequencyBinCount: analyzer.frequencyBinCount,
        sampleRate: options.sampleRate ?? 48000,
        getByteFrequencyData: target =>
          target.set(analyzer.getByteFrequencyData().subarray(0, target.length)),
      };
    },
    dispose: () => {
      disposed = true;
      request++;
      pending = undefined;
      stateListeners.clear();
      sound?.dispose();
    },
  };
};
