import { describe, expect, test } from 'bun:test';
import { createAudioClip, type AudioClipDeps } from './audio-clip';

/** SoundState values of Babylon (AudioV2/soundState) */
const STOPPED = 1;
const STARTED = 3;
const PAUSED = 5;

/** A fake StaticSound that records what was asked of it. */
const fakeSound = () => {
  const sound = {
    state: STOPPED,
    volume: 1,
    playbackRate: 1,
    currentTime: 0,
    calls: [] as string[],
    play(options?: { startOffset?: number }) {
      sound.calls.push(`play:${(options?.startOffset ?? 0).toFixed(2)}`);
      sound.state = STARTED;
    },
    pause() {
      sound.calls.push('pause');
      sound.state = PAUSED;
    },
    resume() {
      sound.calls.push('resume');
      sound.state = STARTED;
    },
    stop() {
      sound.calls.push('stop');
      sound.state = STOPPED;
    },
    dispose() {
      sound.calls.push('dispose');
    },
    onEndedObservable: { add: () => ({}), remove: () => true },
    analyzer: {
      fftSize: 2048,
      get frequencyBinCount() {
        return this.fftSize / 2;
      },
      getByteFrequencyData: () => new Uint8Array([7, 9]),
    },
  };
  return sound;
};

/** A fake engine whose unlock waits until `unlock()` is called. */
const fakeEngine = () => {
  let unlock!: () => void;
  const unlocked = new Promise<void>(resolve => (unlock = resolve));
  return {
    engine: {
      createSoundBufferAsync: async () => ({ duration: 4 }),
      unlockAsync: () => unlocked,
    },
    unlock,
  };
};

const setup = (
  fetchResult: Partial<Response> = { ok: true, arrayBuffer: async () => new ArrayBuffer(8) },
) => {
  const sound = fakeSound();
  const { engine, unlock } = fakeEngine();
  const deps: AudioClipDeps = {
    fetch: async () => fetchResult as Response,
    createSound: async () => sound as never,
    now: () => 1000,
  };
  return { sound, engine: Promise.resolve(engine as never), unlock, deps };
};

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('createAudioClip', () => {
  test('is loading first, then ready with the length of the file', async () => {
    const { engine, deps } = setup();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    const states: string[] = [];
    clip.onStateChange(state => states.push(state.status));
    expect(clip.state().status).toBe('loading');
    await settle();
    expect(clip.state().status).toBe('ready');
    expect(clip.length()).toBe(4);
    expect(states).toEqual(['ready']);
  });

  test('reports an HTTP failure with its status', async () => {
    const { engine, deps } = setup({ ok: false, status: 404, statusText: 'Not Found' });
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    await settle();
    expect(clip.state()).toEqual({ status: 'failed', reason: 'HTTP 404 Not Found' });
  });

  test('a seek before loading plays from there once loaded and unlocked', async () => {
    const { sound, engine, unlock, deps } = setup();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    clip.seek(1.5, true);
    await settle();
    expect(sound.calls).toEqual([]);
    unlock();
    await settle();
    expect(sound.calls).toEqual(['play:1.50']);
  });

  test('a later request overtakes one that waits for the unlock', async () => {
    const { sound, engine, unlock, deps } = setup();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    await settle();
    clip.seek(1, true);
    clip.seek(2, false);
    unlock();
    await settle();
    expect(sound.calls).toEqual([]);
    expect(clip.isPlaying()).toBe(false);
  });

  test('adds the time spent waiting for the unlock to the offset', async () => {
    const { sound, engine, unlock, deps } = setup();
    let now = 1000;
    deps.now = () => now;
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    await settle();
    clip.seek(1, true);
    now = 1500;
    unlock();
    await settle();
    expect(sound.calls).toEqual(['play:1.50']);
  });

  test('pause, play (resume) and stop', async () => {
    const { sound, engine, unlock, deps } = setup();
    unlock();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    await settle();
    clip.play();
    await settle();
    clip.pause();
    clip.play();
    await settle();
    clip.stop();
    expect(sound.calls).toEqual(['play:0.00', 'pause', 'resume', 'stop']);
  });

  test('volume, hidden and playback rate reach the sound', async () => {
    const { sound, engine, deps } = setup();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, { volume: 0.5 }, deps);
    await settle();
    expect(sound.volume).toBe(0.5);
    clip.setHidden(true);
    expect(sound.volume).toBe(0);
    clip.setHidden(false);
    clip.setVolume(2);
    expect(sound.volume).toBe(1);
    clip.setPlaybackRate(0.5);
    expect(sound.playbackRate).toBe(0.5);
  });

  test('the analyzer fills the given array', async () => {
    const { engine, deps } = setup();
    const clip = createAudioClip(
      { url: 'a.mp3', name: 'a.mp3' },
      engine,
      { analyzer: true, sampleRate: 48000 },
      deps,
    );
    await settle();
    const target = new Uint8Array(2);
    clip.analyzer()!.getByteFrequencyData(target);
    expect([...target]).toEqual([7, 9]);
    expect(clip.analyzer()!.sampleRate).toBe(48000);
  });

  test('dispose while loading creates no sound and reports nothing', async () => {
    const { sound, engine, deps } = setup();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    const states: string[] = [];
    clip.onStateChange(state => states.push(state.status));
    clip.dispose();
    await settle();
    expect(sound.calls).toEqual([]);
    expect(states).toEqual([]);
  });

  test('position wraps a looping sound into its length', async () => {
    const { sound, engine, deps } = setup();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, { loop: true }, deps);
    await settle();
    sound.currentTime = 9;
    expect(clip.position()).toBe(1);
  });

  test('a silent seek keeps the position and the next play starts there', async () => {
    const { sound, engine, unlock, deps } = setup();
    unlock();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    await settle();
    clip.seek(1.5, false);
    expect(clip.position()).toBe(1.5);
    clip.play();
    await settle();
    expect(sound.calls).toEqual(['play:1.50']);
    expect(clip.position()).toBe(0);
  });

  test('a silent seek while paused starts at the new offset on play', async () => {
    const { sound, engine, unlock, deps } = setup();
    unlock();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    await settle();
    clip.play();
    await settle();
    clip.pause();
    clip.seek(2.5, false);
    clip.play();
    await settle();
    expect(sound.calls).toEqual(['play:0.00', 'pause', 'stop', 'play:2.50']);
  });

  test('play while a seek-play waits for the unlock keeps the offset', async () => {
    const { sound, engine, unlock, deps } = setup();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, {}, deps);
    await settle();
    clip.seek(2, true);
    clip.play();
    unlock();
    await settle();
    expect(sound.calls).toEqual(['play:2.00']);
  });

  test('the analyzer reports the bins of the configured fft size', async () => {
    const { engine, deps } = setup();
    const clip = createAudioClip({ url: 'a.mp3', name: 'a.mp3' }, engine, { analyzer: true }, deps);
    await settle();
    expect(clip.analyzer()!.frequencyBinCount).toBe(2048);
  });
});
