import { describe, expect, test } from 'bun:test';
import {
  audioActions,
  audioAt,
  audioFrames,
  audioName,
  audioRangeFromSeconds,
  audioSeconds,
  cleanTracks,
  firstFreeStart,
  normalizeAudioItem,
  trackKindsFor,
  uniqueFileName,
  type AudioItem,
} from './audio-math';

const item = (id: string, start: number, duration: number, trimStart = 0): AudioItem => ({
  id,
  kind: 'audio',
  name: id,
  start,
  duration,
  trimStart,
  trimEnd: 0,
  volume: 1,
  source: { kind: 'url', url: `${id}.mp3` },
});

describe('audioAt', () => {
  test('nothing before or after an item', () => {
    expect(audioAt([item('a', 60, 120)], 59)).toEqual([]);
    expect(audioAt([item('a', 60, 120)], 180)).toEqual([]);
  });

  test('inside an item: seconds into the file', () => {
    expect(audioAt([item('a', 60, 120)], 60)).toEqual([{ id: 'a', offset: 0 }]);
    expect(audioAt([item('a', 60, 120)], 150)).toEqual([{ id: 'a', offset: 1.5 }]);
  });

  test('a trimmed start is skipped in the file', () => {
    expect(audioAt([item('a', 0, 60, 30)], 0)).toEqual([{ id: 'a', offset: 0.5 }]);
  });

  test('items of several tracks sound together', () => {
    expect(audioAt([item('a', 0, 120), item('b', 60, 120)], 90)).toEqual([
      { id: 'a', offset: 1.5 },
      { id: 'b', offset: 0.5 },
    ]);
  });

  test('an item not yet loaded (duration 0) never sounds', () => {
    expect(audioAt([item('a', 0, 0)], 0)).toEqual([]);
  });
});

describe('helpers', () => {
  test('audioFrames rounds up to whole frames at 60 FPS', () => {
    expect(audioFrames(1)).toBe(60);
    expect(audioFrames(1.001)).toBe(61);
  });

  test('audioName: file name, or last part of the URL without query', () => {
    expect(audioName({ kind: 'file', name: 'hum.ogg' })).toBe('hum.ogg');
    expect(audioName({ kind: 'url', url: 'https://x.org/a/b/click.mp3?x=1' })).toBe('click.mp3');
    expect(audioName({ kind: 'url', url: 'https://x.org/' })).toBe('x.org');
  });

  test('trackKindsFor fills missing entries with animation', () => {
    expect(trackKindsFor(undefined, 2)).toEqual(['animation', 'animation']);
    expect(trackKindsFor(['audio'], 2)).toEqual(['audio', 'animation']);
    expect(trackKindsFor(['animation', 'audio', 'audio'], 2)).toEqual(['animation', 'audio']);
  });

  test('normalizeAudioItem cleans values and drops items without a source', () => {
    expect(
      normalizeAudioItem({
        kind: 'audio',
        name: 'a',
        start: -3,
        duration: 120.4,
        trimStart: -1,
        trimEnd: 10,
        volume: 3,
        source: { kind: 'url', url: 'a.mp3' },
      }),
    ).toEqual({
      kind: 'audio',
      name: 'a',
      start: 0,
      duration: 120.4,
      trimStart: 0,
      trimEnd: 10,
      volume: 1,
      source: { kind: 'url', url: 'a.mp3' },
    });
    expect(normalizeAudioItem({ kind: 'audio', name: 'a', start: 0, duration: 1 })).toBeNull();
  });
});

describe('firstFreeStart', () => {
  test('keeps a free start', () => {
    expect(firstFreeStart([{ start: 0, duration: 60 }], 30, 60)).toBe(60);
    expect(firstFreeStart([], 30, 5)).toBe(5);
  });

  test('moves behind an item it overlaps', () => {
    expect(firstFreeStart([{ start: 0, duration: 60 }], 60, 0)).toBe(60);
    expect(
      firstFreeStart(
        [
          { start: 0, duration: 60 },
          { start: 60, duration: 10 },
        ],
        5,
        0,
      ),
    ).toBe(70);
  });

  test('skips gaps that are too small, ignores unloaded items', () => {
    expect(
      firstFreeStart(
        [
          { start: 0, duration: 10 },
          { start: 20, duration: 10 },
        ],
        30,
        0,
      ),
    ).toBe(30);
    expect(firstFreeStart([{ start: 0, duration: 0 }], 60, 0)).toBe(0);
  });
});

describe('cleanTracks', () => {
  test('drops items of the wrong kind and orders animation before audio', () => {
    const a = { kind: 'audio', id: 'a' };
    const s = { kind: 'sequence', id: 's' };
    const sp = { kind: 'spacer', id: 'sp' };
    expect(cleanTracks([[a, sp], [s, a], [s]], ['animation', 'audio', 'animation'])).toEqual({
      rows: [[sp], [s], [a]],
      kinds: ['animation', 'animation', 'audio'],
    });
  });
});

describe('audioActions', () => {
  const cues = [
    { id: 'a', offset: 1 },
    { id: 'b', offset: 2 },
  ];

  test('starts only the clips that began sounding', () => {
    const result = audioActions(new Set(['a']), cues, ['a', 'b', 'c'], false);
    expect(result.play).toEqual([{ id: 'b', offset: 2 }]);
    expect(result.silence).toEqual([]);
  });

  test('silences only the clips that stopped sounding', () => {
    const result = audioActions(new Set(['a', 'c']), [cues[0]], ['a', 'b', 'c'], false);
    expect(result.play).toEqual([]);
    expect(result.silence).toEqual(['c']);
  });

  test('re-places everything when forced', () => {
    const result = audioActions(new Set(['a']), cues, ['a', 'b', 'c'], true);
    expect(result.play).toEqual(cues);
    expect(result.silence).toEqual(['c']);
  });
});

describe('audioRangeFromSeconds', () => {
  /** the dialog's initial values for an item with these frames */
  const initial = (trimStart: number, duration: number) => ({
    fromS: audioSeconds(trimStart),
    toS: audioSeconds(trimStart + duration),
    trimStart,
    duration,
  });

  test('unchanged fields keep the exact frames', () => {
    const init = initial(7, 83); // shown as 0.12 to 1.5
    expect(audioRangeFromSeconds(init.fromS, init.toS, 100, init)).toEqual({
      trimStart: 7,
      duration: 83,
      trimEnd: 10,
    });
  });

  test('an edited end is rounded to frames and clamped to the file', () => {
    const init = initial(0, 100); // shown as 0 to 1.67
    expect(audioSeconds(100)).toBe(1.67);
    expect(audioRangeFromSeconds(0, 1.7, 100, init)).toEqual({
      trimStart: 0,
      duration: 100,
      trimEnd: 0,
    });
    expect(audioRangeFromSeconds(0, 1, 100, init)).toEqual({
      trimStart: 0,
      duration: 60,
      trimEnd: 40,
    });
  });

  test('an edited start keeps an unchanged end', () => {
    const init = initial(0, 97);
    expect(audioRangeFromSeconds(0.5, init.toS, 100, init)).toEqual({
      trimStart: 30,
      duration: 67,
      trimEnd: 3,
    });
  });

  test('no usable range: null', () => {
    const init = initial(0, 100);
    expect(audioRangeFromSeconds(1, 0.5, 100, init)).toBeNull();
    expect(audioRangeFromSeconds(1, 1, 100, init)).toBeNull();
    expect(audioRangeFromSeconds(-0.1, 1, 100, init)).toBeNull();
    expect(audioRangeFromSeconds(2, 3, 100, init)).toBeNull();
    expect(audioRangeFromSeconds(NaN, 1, 100, init)).toBeNull();
    // shorter than a frame once rounded
    expect(audioRangeFromSeconds(0.5, 0.505, 100, init)).toBeNull();
  });
});

describe('uniqueFileName', () => {
  test('numbers the name before the extension', () => {
    const taken = new Set(['click.wav']);
    expect(uniqueFileName('click.wav', n => taken.has(n))).toBe('click (2).wav');
  });

  test('skips numbers already taken', () => {
    const taken = new Set(['click.wav', 'click (2).wav', 'click (3).wav']);
    expect(uniqueFileName('click.wav', n => taken.has(n))).toBe('click (4).wav');
  });

  test('names without an extension get the number at the end', () => {
    expect(uniqueFileName('hum', n => n === 'hum')).toBe('hum (2)');
    expect(uniqueFileName('.wav', n => n === '.wav')).toBe('.wav (2)');
  });
});
