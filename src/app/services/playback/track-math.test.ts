import { describe, expect, test } from 'bun:test';
import {
  normalizeTrack,
  packStarts,
  placeItem,
  snapStart,
  trackEnd,
  trackPosition,
  type Placed,
} from './track-math';

// [0, 100), gap, [150, 200), [200, 230)
const track: Placed[] = [
  { id: 'a', start: 0, duration: 100 },
  { id: 'b', start: 150, duration: 50 },
  { id: 'c', start: 200, duration: 30 },
];

describe('trackEnd', () => {
  test('end of the last item, 0 when empty', () => {
    expect(trackEnd(track)).toBe(230);
    expect(trackEnd([])).toBe(0);
  });
});

describe('trackPosition', () => {
  test('forwards an item covers [start, end)', () => {
    expect(trackPosition(track, 0, 1)).toEqual({ index: 0, start: 0 });
    expect(trackPosition(track, 99.5, 1)).toEqual({ index: 0, start: 0 });
    expect(trackPosition(track, 150, 1)).toEqual({ index: 1, start: 150 });
    expect(trackPosition(track, 200, 1)).toEqual({ index: 2, start: 200 });
  });

  test('backwards an item covers (start, end]', () => {
    expect(trackPosition(track, 100, -1)).toEqual({ index: 0, start: 0 });
    expect(trackPosition(track, 200, -1)).toEqual({ index: 1, start: 150 });
    expect(trackPosition(track, 230, -1)).toEqual({ index: 2, start: 200 });
    expect(trackPosition(track, 150, -1)).toBeNull();
  });

  test('a gap, the end and an empty track have no item', () => {
    expect(trackPosition(track, 100, 1)).toBeNull();
    expect(trackPosition(track, 120, -1)).toBeNull();
    expect(trackPosition(track, 230, 1)).toBeNull();
    expect(trackPosition([], 10, 1)).toBeNull();
  });
});

describe('packStarts', () => {
  test('back to back from 0', () => {
    expect(packStarts([100, 60, 30])).toEqual([0, 100, 160]);
    expect(packStarts([])).toEqual([]);
  });
});

describe('normalizeTrack', () => {
  test('items without start are packed after their predecessor', () => {
    const items = normalizeTrack([
      { duration: 100 },
      { duration: 60 },
      { start: 300, duration: 10 },
    ]);
    expect(items.map(it => it.start)).toEqual([0, 100, 300]);
  });

  test('sorted by start; overlaps move to the end of their predecessor; whole frames', () => {
    const items = normalizeTrack([
      { start: 50.4, duration: 100 },
      { start: 0, duration: 80 },
      { start: 400, duration: 10 },
    ]);
    expect(items.map(it => [it.start, it.duration])).toEqual([
      [0, 80],
      [80, 100],
      [400, 10],
    ]);
  });
});

describe('placeItem', () => {
  test('a free spot keeps the wanted start, rounded', () => {
    expect(placeItem(track, 20, 110)).toBe(110);
    expect(placeItem(track, 20, 110.6)).toBe(111);
    expect(placeItem(track, 50, 500)).toBe(500);
  });

  test('stops at the next item', () => {
    expect(placeItem(track, 40, 120)).toBe(110);
  });

  test('a start inside an item moves to its end', () => {
    expect(placeItem(track, 20, 90)).toBe(100);
    expect(placeItem(track, 20, 210)).toBe(230);
  });

  test('null when the gap is too short', () => {
    expect(placeItem(track, 60, 100)).toBeNull();
  });

  test('never before 0', () => {
    expect(placeItem([], 10, -15)).toBe(0);
  });

  test('ignores the item itself', () => {
    expect(placeItem(track, 50, 160, 'b')).toBe(150);
    expect(placeItem(track, 50, 120, 'b')).toBe(120);
  });
});

describe('snapStart', () => {
  test('the left edge snaps to the nearest target within the threshold', () => {
    expect(snapStart(103, 20, [100, 150], 5)).toBe(100);
  });

  test('the right edge snaps too', () => {
    expect(snapStart(128, 20, [150], 5)).toBe(130);
  });

  test('the nearest of all candidates wins', () => {
    expect(snapStart(102, 20, [100, 123], 5)).toBe(103);
  });

  test('nothing within the threshold: unchanged', () => {
    expect(snapStart(110, 20, [100, 150], 5)).toBe(110);
    expect(snapStart(110, 20, [], 5)).toBe(110);
  });
});

describe('fractional durations', () => {
  test('placeItem moves a start inside a fractional item to the next whole frame', () => {
    expect(placeItem([{ id: 'a', start: 0, duration: 41.67 }], 10, 41)).toBe(42);
  });

  test('placeItem keeps whole-frame starts before the next item', () => {
    const gap: Placed[] = [
      { id: 'a', start: 0, duration: 10 },
      { id: 'b', start: 30, duration: 5 },
    ];
    // 25 would overlap b (35 > 30): the latest start is floor(30 - 10) = 20
    expect(placeItem(gap, 10, 25.4)).toBe(20);
    // the gap [10, 30) is too short for 20.5 frames from a whole-frame start
    expect(placeItem(gap, 20.5, 10)).toBeNull();
  });

  test('normalizeTrack rounds a predecessor end up to a whole frame', () => {
    expect(normalizeTrack([{ duration: 41.67 }, { duration: 10 }]).map(it => it.start)).toEqual([
      0, 42,
    ]);
  });
});
