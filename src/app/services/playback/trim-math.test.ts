import { describe, expect, test } from 'bun:test';
import { normalizeTrims, splitAt, trimEdge } from './trim-math';

const none = { previousEnd: 0, nextStart: Infinity };
// an animation of 100 frames placed at 10, untrimmed
const item = { start: 10, duration: 100, speed: 1, reverse: false, trimStart: 0, trimEnd: 0 };

describe('trimEdge, left edge', () => {
  test('cuts the start and keeps the content in place', () => {
    expect(trimEdge(item, 'left', 30, none, true)).toEqual({
      start: 30,
      duration: 80,
      trimStart: 20,
      trimEnd: 0,
    });
  });

  test('cannot reach before the start of the animation', () => {
    expect(trimEdge(item, 'left', 0, none, true)).toEqual({
      start: 10,
      duration: 100,
      trimStart: 0,
      trimEnd: 0,
    });
    const trimmed = { ...item, start: 30, duration: 80, trimStart: 20 };
    expect(trimEdge(trimmed, 'left', 5, none, true)).toEqual({
      start: 10,
      duration: 100,
      trimStart: 0,
      trimEnd: 0,
    });
  });

  test('stops at the previous item and keeps at least one frame', () => {
    const trimmed = { ...item, start: 30, duration: 80, trimStart: 20 };
    expect(trimEdge(trimmed, 'left', 5, { previousEnd: 24.5, nextStart: Infinity }, true)).toEqual({
      start: 25,
      duration: 85,
      trimStart: 15,
      trimEnd: 0,
    });
    expect(trimEdge(item, 'left', 500, none, true)).toEqual({
      start: 109,
      duration: 1,
      trimStart: 99,
      trimEnd: 0,
    });
  });

  test('never starts inside a previous item that ends just after a whole frame', () => {
    const trimmed = { ...item, start: 70, duration: 40, trimStart: 60 };
    const previousEnd = 21 / 0.35; // 60.00000000000001
    expect(trimEdge(trimmed, 'left', 60, { previousEnd, nextStart: Infinity }, true)?.start).toBe(
      61,
    );
  });

  test('a reversed item trims the end of its animation on the left', () => {
    expect(trimEdge({ ...item, reverse: true }, 'left', 30, none, true)).toEqual({
      start: 30,
      duration: 80,
      trimStart: 0,
      trimEnd: 20,
    });
  });

  test('speed scales the trimmed animation frames', () => {
    const fast = { ...item, start: 0, duration: 50, speed: 2 };
    expect(trimEdge(fast, 'left', 10, none, true)).toEqual({
      start: 10,
      duration: 40,
      trimStart: 20,
      trimEnd: 0,
    });
  });
});

describe('trimEdge, right edge', () => {
  test('cuts the end', () => {
    expect(trimEdge(item, 'right', 60, none, true)).toEqual({
      start: 10,
      duration: 50,
      trimStart: 0,
      trimEnd: 50,
    });
  });

  test('cannot reach past the end of the animation or into the next item', () => {
    expect(trimEdge(item, 'right', 200, none, true)?.duration).toBe(100);
    const trimmed = { ...item, duration: 50, trimEnd: 50 };
    expect(trimEdge(trimmed, 'right', 100, { previousEnd: 0, nextStart: 80 }, true)).toEqual({
      start: 10,
      duration: 70,
      trimStart: 0,
      trimEnd: 30,
    });
  });

  test('keeps at least one frame', () => {
    expect(trimEdge(item, 'right', -50, none, true)).toEqual({
      start: 10,
      duration: 1,
      trimStart: 0,
      trimEnd: 99,
    });
  });
});

describe('trimEdge, spacers', () => {
  const spacer = { start: 10, duration: 50 };
  test('edges change start and duration without a content limit', () => {
    expect(trimEdge(spacer, 'left', 0, none, false)).toEqual({
      start: 0,
      duration: 60,
      trimStart: 0,
      trimEnd: 0,
    });
    expect(trimEdge(spacer, 'right', 500, none, false)?.duration).toBe(490);
  });
});

describe('splitAt', () => {
  test('two parts that play on seamlessly', () => {
    expect(splitAt(item, 40, true)).toEqual([
      { start: 10, duration: 30, trimStart: 0, trimEnd: 70 },
      { start: 40, duration: 70, trimStart: 30, trimEnd: 0 },
    ]);
  });

  test('keeps existing trims and scales with the speed', () => {
    const fast = { ...item, start: 0, duration: 50, speed: 2, trimStart: 4, trimEnd: 6 };
    expect(splitAt(fast, 20, true)).toEqual([
      { start: 0, duration: 20, trimStart: 4, trimEnd: 66 },
      { start: 20, duration: 30, trimStart: 44, trimEnd: 6 },
    ]);
  });

  test('a reversed item: the first part plays the end of the animation', () => {
    expect(splitAt({ ...item, start: 0, reverse: true }, 30, true)).toEqual([
      { start: 0, duration: 30, trimStart: 70, trimEnd: 0 },
      { start: 30, duration: 70, trimStart: 0, trimEnd: 30 },
    ]);
  });

  test('rounds the cut to a whole frame; needs a frame on each side', () => {
    expect(splitAt(item, 40.6, true)?.[1].start).toBe(41);
    expect(splitAt(item, 10.4, true)).toBeNull();
    expect(splitAt(item, 110, true)).toBeNull();
    expect(splitAt(item, 5, true)).toBeNull();
  });

  test('spacers split into two spacers', () => {
    expect(splitAt({ start: 0, duration: 60 }, 20, false)).toEqual([
      { start: 0, duration: 20, trimStart: 0, trimEnd: 0 },
      { start: 20, duration: 40, trimStart: 0, trimEnd: 0 },
    ]);
  });
});

describe('normalizeTrims', () => {
  test('keeps valid trims', () => {
    expect(normalizeTrims(10, 20, 150, 1)).toEqual({ trimStart: 10, trimEnd: 20 });
  });

  test('missing, negative or broken values are 0', () => {
    expect(normalizeTrims(undefined, -5, 150, 1)).toEqual({ trimStart: 0, trimEnd: 0 });
    expect(normalizeTrims('x', NaN, 150, 1)).toEqual({ trimStart: 0, trimEnd: 0 });
    expect(normalizeTrims(Infinity, 5, 150, 1)).toEqual({ trimStart: 0, trimEnd: 5 });
  });

  test('drops trims that leave less than one frame on the time axis', () => {
    expect(normalizeTrims(100, 49.5, 150, 1)).toEqual({ trimStart: 0, trimEnd: 0 });
    // 9 animation frames at 10× are 0.9 frames on the time axis
    expect(normalizeTrims(100, 41, 150, 10)).toEqual({ trimStart: 0, trimEnd: 0 });
    expect(normalizeTrims(100, 40, 150, 10)).toEqual({ trimStart: 100, trimEnd: 40 });
  });

  test('without the animation the trims are only cleaned', () => {
    expect(normalizeTrims(100, 80, undefined, 1)).toEqual({ trimStart: 100, trimEnd: 80 });
  });
});
