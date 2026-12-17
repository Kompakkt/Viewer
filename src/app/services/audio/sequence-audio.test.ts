import { describe, expect, test } from 'bun:test';
import type { AudioClip, AudioClipState } from './audio-clip';
import { SequenceAudio, type AudioItemState } from './sequence-audio';
import type { AudioItem } from '../playback/audio-math';

/** A clip that records what it was told. */
class FakeClip implements AudioClip {
  calls: string[] = [];
  disposed = false;
  rate = 1;
  volume = 1;
  #state: AudioClipState = { status: 'loading' };
  #listeners = new Set<(state: AudioClipState) => void>();
  #length: number | undefined;

  constructor(
    readonly name: string,
    readonly url: string,
  ) {}

  /** the file finished loading, `seconds` long */
  load(seconds: number) {
    this.#length = seconds;
    this.#state = { status: 'ready' };
    this.#listeners.forEach(listener => listener(this.#state));
  }

  state = () => this.#state;
  onStateChange(listener: (state: AudioClipState) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  play = () => this.calls.push('play');
  pause = () => this.calls.push('pause');
  stop = () => this.calls.push('stop');
  seek = (offset: number, playing: boolean) =>
    this.calls.push(playing ? `play@${offset.toFixed(2)}` : 'silent');
  position = () => 0;
  isPlaying = () => false;
  setVolume = (volume: number) => (this.volume = volume);
  setHidden = () => {};
  setPlaybackRate = (rate: number) => (this.rate = rate);
  length = () => this.#length;
  analyzer = () => undefined;
  dispose = () => (this.disposed = true);
}

const setup = () => {
  const clips: FakeClip[] = [];
  const lengths: Array<[string, number]> = [];
  const revoked: string[] = [];
  let states: ReadonlyMap<string, AudioItemState> = new Map();
  let urls = 0;
  const audio = new SequenceAudio({
    createClip: (source, volume) => {
      const clip = new FakeClip(source.name, source.url);
      clip.volume = volume;
      clips.push(clip);
      return clip;
    },
    setAudioLength: (id, frames) => lengths.push([id, frames]),
    onStates: next => (states = next),
    createObjectURL: file => `blob:${file.name}:${++urls}`,
    revokeObjectURL: url => revoked.push(url),
  });
  return { audio, clips, lengths, revoked, states: () => states };
};

const item = (id: string, start: number, duration: number, extra: Partial<AudioItem> = {}) =>
  ({
    id,
    kind: 'audio',
    name: id,
    start,
    duration,
    trimStart: 0,
    trimEnd: 0,
    volume: 1,
    source: { kind: 'url', url: `${id}.mp3` },
    ...extra,
  }) as AudioItem;

const file = (name: string, size = 10, lastModified = 1) =>
  ({ name, size, lastModified, type: 'audio/wav' }) as File;

describe('SequenceAudio clips', () => {
  test('makes one clip per item, keeps it, and disposes it when the item goes', () => {
    const { audio, clips } = setup();
    const a = item('a', 0, 60);
    audio.reconcile([a, item('b', 60, 60)]);
    expect(clips.map(clip => clip.url)).toEqual(['a.mp3', 'b.mp3']);
    audio.reconcile([a]);
    expect(clips.length).toBe(2);
    expect(clips[1].disposed).toBe(true);
    expect(clips[0].disposed).toBe(false);
  });

  test('a new URL replaces the clip; a volume change does not', () => {
    const { audio, clips } = setup();
    audio.reconcile([item('a', 0, 60)]);
    audio.reconcile([item('a', 0, 60, { volume: 0.5 })]);
    expect(clips.length).toBe(1);
    expect(clips[0].volume).toBe(0.5);
    audio.reconcile([item('a', 0, 60, { source: { kind: 'url', url: 'other.mp3' } })]);
    expect(clips.length).toBe(2);
    expect(clips[0].disposed).toBe(true);
  });

  test('reports the length once loaded and the states of all items', () => {
    const { audio, clips, lengths, states } = setup();
    audio.reconcile([
      item('a', 0, 0),
      item('f', 0, 0, { source: { kind: 'file', name: 'x.wav' } }),
    ]);
    expect(states().get('a')).toEqual({ status: 'loading' });
    expect(states().get('f')).toEqual({ status: 'missing' });
    clips[0].load(2);
    expect(lengths).toEqual([['a', 120]]);
    expect(states().get('a')).toEqual({ status: 'ready' });
  });

  test('new clips get the current rate', () => {
    const { audio, clips } = setup();
    audio.setRate(2);
    audio.reconcile([item('a', 0, 60)]);
    expect(clips[0].rate).toBe(2);
  });
});

describe('SequenceAudio sync', () => {
  test('starts an item where the time is in it, with its trim', () => {
    const { audio, clips } = setup();
    const items = [item('a', 60, 120, { trimStart: 30 })];
    audio.reconcile(items);
    audio.sync(items, 90, true);
    expect(clips[0].calls).toEqual(['play@1.00']);
  });

  test('a clip that keeps sounding is not restarted, not even when another starts', () => {
    const { audio, clips } = setup();
    const items = [item('a', 0, 600), item('b', 120, 60)];
    audio.reconcile(items);
    audio.sync(items, 0, true);
    audio.sync(items, 1, true);
    audio.sync(items, 130, true);
    expect(clips[0].calls).toEqual(['play@0.00']);
    expect(clips[1].calls).toEqual(['play@0.17']);
  });

  test('an item silences when the time leaves it, and force places all again', () => {
    const { audio, clips } = setup();
    const items = [item('a', 0, 60)];
    audio.reconcile(items);
    audio.sync(items, 10, true);
    audio.sync(items, 70, true);
    expect(clips[0].calls).toEqual(['play@0.17', 'silent']);
    audio.sync(items, 30, true, true);
    expect(clips[0].calls.at(-1)).toBe('play@0.50');
  });

  test('silence stops sounding clips; the next sync starts them again', () => {
    const { audio, clips } = setup();
    const items = [item('a', 0, 600)];
    audio.reconcile(items);
    audio.sync(items, 0, true);
    audio.silence();
    // a hidden tab: time jumped while silent, the next tick starts at the new time
    audio.sync(items, 300, true);
    expect(clips[0].calls).toEqual(['play@0.00', 'silent', 'play@5.00']);
  });

  test('not playing is silent', () => {
    const { audio, clips } = setup();
    const items = [item('a', 0, 600)];
    audio.reconcile(items);
    audio.sync(items, 0, true);
    audio.sync(items, 10, false);
    expect(clips[0].calls).toEqual(['play@0.00', 'silent']);
  });

  test('a clip made while playing starts on the next sync', () => {
    const { audio, clips } = setup();
    const missing = item('f', 0, 600, { source: { kind: 'file', name: 'x.wav' } });
    const items = [item('a', 0, 600), missing];
    audio.reconcile(items);
    audio.sync(items, 0, true);
    audio.setFile('x.wav', file('x.wav'));
    audio.reconcile(items);
    audio.sync(items, 60, true);
    expect(clips[0].calls).toEqual(['play@0.00']);
    expect(clips[1].calls).toEqual(['play@1.00']);
  });
});

describe('SequenceAudio files', () => {
  test('a different file with a taken name gets a free name; earlier items keep theirs', () => {
    const { audio } = setup();
    expect(audio.addFile(file('click.wav', 10))).toBe('click.wav');
    expect(audio.addFile(file('click.wav', 20))).toBe('click (2).wav');
    expect(audio.addFile(file('click.wav', 30))).toBe('click (3).wav');
  });

  test('the same file again keeps its name and URL', () => {
    const { audio, clips } = setup();
    expect(audio.addFile(file('click.wav'))).toBe('click.wav');
    expect(audio.addFile(file('click.wav'))).toBe('click.wav');
    audio.reconcile([item('f', 0, 60, { source: { kind: 'file', name: 'click.wav' } })]);
    expect(clips[0].url).toBe('blob:click.wav:1');
  });

  test('setFile replaces the file of a name and revokes the old URL', () => {
    const { audio, clips, revoked } = setup();
    const items = [item('f', 0, 60, { source: { kind: 'file', name: 'x.wav' } })];
    audio.setFile('x.wav', file('picked.wav'));
    audio.reconcile(items);
    audio.setFile('x.wav', file('other.wav', 99));
    audio.reconcile(items);
    expect(revoked).toEqual(['blob:picked.wav:1']);
    expect(clips.map(clip => clip.url)).toEqual(['blob:picked.wav:1', 'blob:other.wav:2']);
    expect(clips[0].disposed).toBe(true);
  });

  test('dispose disposes clips and revokes URLs', () => {
    const { audio, clips, revoked } = setup();
    audio.addFile(file('x.wav'));
    audio.reconcile([item('f', 0, 60, { source: { kind: 'file', name: 'x.wav' } })]);
    audio.dispose();
    expect(clips[0].disposed).toBe(true);
    expect(revoked).toEqual(['blob:x.wav:1']);
  });
});
