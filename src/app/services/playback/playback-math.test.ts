import { describe, expect, test } from 'bun:test';
import {
  MAX_SPEED,
  MIN_SPEED,
  isValidSpeed,
  itemFrameRange,
  minorStep,
  normalizeSpeed,
  pxToUnits,
  rulerStep,
  speedDuration,
} from './playback-math';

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

describe('itemFrameRange with speed', () => {
  // an animation from frame 10 to 40 at 2×: the item is 15 frames long
  const fast = { first: 10, last: 40, duration: 15, speed: 2 };

  test('forwards: a position maps to position × speed frames into the animation', () => {
    expect(itemFrameRange({ ...fast, position: 0, reverse: false, direction: 1 })).toEqual({
      from: 10,
      to: 40,
    });
    expect(itemFrameRange({ ...fast, position: 6, reverse: false, direction: 1 })).toEqual({
      from: 22,
      to: 40,
    });
  });

  test('reversed and backwards use the same scale', () => {
    expect(itemFrameRange({ ...fast, position: 6, reverse: true, direction: 1 })).toEqual({
      from: 28,
      to: 10,
    });
    expect(itemFrameRange({ ...fast, position: 15, reverse: false, direction: -1 })).toEqual({
      from: 40,
      to: 10,
    });
  });

  test('slow items: 0.5× spreads the animation over twice the frames', () => {
    const slow = { first: 10, last: 40, duration: 60, speed: 0.5 };
    expect(itemFrameRange({ ...slow, position: 30, reverse: false, direction: 1 })).toEqual({
      from: 25,
      to: 40,
    });
  });

  test('the position is clamped to the item', () => {
    expect(itemFrameRange({ ...fast, position: 99, reverse: false, direction: 1 })).toEqual({
      from: 40,
      to: 40,
    });
  });
});

describe('speed helpers', () => {
  test('isValidSpeed: within 0.1–10, at most two decimals', () => {
    expect(MIN_SPEED).toBe(0.1);
    expect(MAX_SPEED).toBe(10);
    for (const ok of [0.1, 0.5, 1, 1.25, 2, 10]) expect(isValidSpeed(ok)).toBe(true);
    for (const bad of [0, -1, 0.09, 10.01, 1.234, NaN, Infinity])
      expect(isValidSpeed(bad)).toBe(false);
  });

  test('normalizeSpeed: missing or broken values give 1, others are rounded and clamped', () => {
    expect(normalizeSpeed(undefined)).toBe(1);
    expect(normalizeSpeed('2')).toBe(1);
    expect(normalizeSpeed(NaN)).toBe(1);
    expect(normalizeSpeed(0)).toBe(1);
    expect(normalizeSpeed(-2)).toBe(1);
    expect(normalizeSpeed(1.234)).toBe(1.23);
    expect(normalizeSpeed(0.01)).toBe(0.1);
    expect(normalizeSpeed(50)).toBe(10);
    expect(normalizeSpeed(2)).toBe(2);
  });

  test('speedDuration: the animation length divided by the speed', () => {
    expect(speedDuration(150, 1)).toBe(150);
    expect(speedDuration(150, 2)).toBe(75);
    expect(speedDuration(150, 0.5)).toBe(300);
  });
});
