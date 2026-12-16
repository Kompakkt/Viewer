import { describe, expect, test } from 'bun:test';
import { itemFrameRange, minorStep, pxToUnits, rulerStep, trackPosition } from './playback-math';

// an animation group from frame 10 to 40, in an item as long as the animation
const group = { first: 10, last: 40, duration: 30 };

describe('itemFrameRange', () => {
  test('forward item, sequence forwards: from the position to the end of the animation', () => {
    expect(itemFrameRange({ ...group, position: 0, reverse: false, direction: 1 })).toEqual({
      from: 10,
      to: 40,
    });
    expect(itemFrameRange({ ...group, position: 12, reverse: false, direction: 1 })).toEqual({
      from: 22,
      to: 40,
    });
  });

  test('reversed item, sequence forwards: the animation runs from its end to its start', () => {
    expect(itemFrameRange({ ...group, position: 0, reverse: true, direction: 1 })).toEqual({
      from: 40,
      to: 10,
    });
    expect(itemFrameRange({ ...group, position: 12, reverse: true, direction: 1 })).toEqual({
      from: 28,
      to: 10,
    });
  });

  test('forward item, sequence backwards: the animation runs back to its start', () => {
    expect(itemFrameRange({ ...group, position: 30, reverse: false, direction: -1 })).toEqual({
      from: 40,
      to: 10,
    });
    expect(itemFrameRange({ ...group, position: 12, reverse: false, direction: -1 })).toEqual({
      from: 22,
      to: 10,
    });
  });

  test('reversed item, sequence backwards: the animation runs forwards', () => {
    expect(itemFrameRange({ ...group, position: 30, reverse: true, direction: -1 })).toEqual({
      from: 10,
      to: 40,
    });
    expect(itemFrameRange({ ...group, position: 12, reverse: true, direction: -1 })).toEqual({
      from: 28,
      to: 40,
    });
  });

  test('an item longer than its animation keeps the frames inside the animation', () => {
    const long = { first: 10, last: 40, duration: 50 };
    expect(itemFrameRange({ ...long, position: 45, reverse: false, direction: 1 })).toEqual({
      from: 40,
      to: 40,
    });
    expect(itemFrameRange({ ...long, position: 50, reverse: true, direction: -1 })).toEqual({
      from: 10,
      to: 40,
    });
  });

  test('a position outside the item counts as its nearest edge', () => {
    expect(itemFrameRange({ ...group, position: -5, reverse: false, direction: 1 })).toEqual({
      from: 10,
      to: 40,
    });
    expect(itemFrameRange({ ...group, position: 99, reverse: false, direction: -1 })).toEqual({
      from: 40,
      to: 10,
    });
  });
});

describe('trackPosition', () => {
  // items of 100, 50 and 30 frames: [0, 100), [100, 150), [150, 180)
  const durations = [100, 50, 30];

  test('forwards an item covers [start, end)', () => {
    expect(trackPosition(durations, 0, 1)).toEqual({ index: 0, start: 0 });
    expect(trackPosition(durations, 99.5, 1)).toEqual({ index: 0, start: 0 });
    expect(trackPosition(durations, 100, 1)).toEqual({ index: 1, start: 100 });
    expect(trackPosition(durations, 160, 1)).toEqual({ index: 2, start: 150 });
  });

  test('backwards an item covers (start, end]', () => {
    expect(trackPosition(durations, 100, -1)).toEqual({ index: 0, start: 0 });
    expect(trackPosition(durations, 100.5, -1)).toEqual({ index: 1, start: 100 });
    expect(trackPosition(durations, 150, -1)).toEqual({ index: 1, start: 100 });
    expect(trackPosition(durations, 0, -1)).toEqual({ index: 0, start: 0 });
  });

  test('at or past the end: the last item', () => {
    expect(trackPosition(durations, 180, 1)).toEqual({ index: 2, start: 150 });
    expect(trackPosition(durations, 500, -1)).toEqual({ index: 2, start: 150 });
  });

  test('an empty track has no item', () => {
    expect(trackPosition([], 10, 1)).toBeNull();
  });
});

describe('rulerStep', () => {
  test('the smallest 1, 2, 5 × 10^k step whose ticks are far enough apart', () => {
    // 1000 frames on 1000 px: 1 px per frame, 60 px → 100 frames
    expect(rulerStep(1000, 1000, 60, 1)).toBe(100);
    // 100 frames on 1000 px: 10 px per frame, 60 px → 6 frames → 10
    expect(rulerStep(100, 1000, 60, 1)).toBe(10);
    // 300 frames on 1000 px: 60 px → 18 frames → 20
    expect(rulerStep(300, 1000, 60, 1)).toBe(20);
    // 5000 frames on 800 px: 60 px → 375 frames → 500
    expect(rulerStep(5000, 800, 60, 1)).toBe(500);
  });

  test('never below the minimal step', () => {
    expect(rulerStep(10, 1000, 60, 1)).toBe(1);
    // seconds: 2 s on 1000 px: 60 px → 0.12 s → 0.2
    expect(rulerStep(2, 1000, 60, 0.1)).toBe(0.2);
    expect(rulerStep(0.5, 1000, 60, 0.1)).toBe(0.1);
  });

  test('no width yet: one step over everything', () => {
    expect(rulerStep(300, 0, 60, 1)).toBe(300);
  });
});

describe('minorStep', () => {
  test('a fifth of the step, a quarter for 2 × 10^k', () => {
    expect(minorStep(100, 1)).toBe(20);
    expect(minorStep(20, 1)).toBe(5);
    expect(minorStep(5, 1)).toBe(1);
    expect(minorStep(0.5, 0.1)).toBe(0.1);
  });

  test('none when finer than the minimal step', () => {
    expect(minorStep(1, 1)).toBeNull();
    expect(minorStep(2, 1)).toBeNull();
    expect(minorStep(0.2, 0.1)).toBeNull();
  });
});

describe('pxToUnits', () => {
  test('pixels of one view to frames or seconds', () => {
    expect(pxToUnits(250, 1000, 400)).toBe(100);
    expect(pxToUnits(0, 1000, 400)).toBe(0);
  });

  test('no width yet: 0', () => {
    expect(pxToUnits(250, 0, 400)).toBe(0);
  });
});
