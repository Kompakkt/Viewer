import { describe, expect, test } from 'bun:test';
import { itemFrameRange, stepCursorsBackwards } from './playback-math';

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

describe('stepCursorsBackwards', () => {
  test('the longest row moves; a shorter row waits at its end', () => {
    expect(stepCursorsBackwards([100, 40], [100, 40], 10)).toEqual({
      cursors: [90, 40],
      ended: false,
    });
  });

  test('a waiting row follows once the playhead passes below its end', () => {
    expect(stepCursorsBackwards([45, 40], [100, 40], 10)).toEqual({
      cursors: [35, 35],
      ended: false,
    });
  });

  test('a sought row moves on its own', () => {
    expect(stepCursorsBackwards([90, 20], [100, 40], 10)).toEqual({
      cursors: [80, 10],
      ended: false,
    });
  });

  test('cursors stop at 0, and playback ends when all are there', () => {
    expect(stepCursorsBackwards([5, 3], [100, 40], 10)).toEqual({ cursors: [0, 0], ended: true });
  });

  test('an empty row stays at 0', () => {
    expect(stepCursorsBackwards([0, 50], [0, 50], 10)).toEqual({
      cursors: [0, 40],
      ended: false,
    });
  });

  test('no rows: ended', () => {
    expect(stepCursorsBackwards([], [], 10)).toEqual({ cursors: [], ended: true });
  });
});
