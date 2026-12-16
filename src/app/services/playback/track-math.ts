import type { Direction } from './playback-math';

/** An item placed on a track: its start and duration in frames */
export type Placed = { id: string; start: number; duration: number };

type Span = { start: number; duration: number };

/** Where a track ends: the end of its last item (tracks are sorted by start), 0 when empty. */
export function trackEnd(items: Span[]): number {
  const last = items.at(-1);
  return last ? last.start + last.duration : 0;
}

/**
 * The item of a sorted track under `time`, and its start. Forwards an item covers [start, end),
 * backwards (start, end]. In a gap, past the end or in an empty track: null.
 */
export function trackPosition(
  items: Span[],
  time: number,
  direction: Direction,
): { index: number; start: number } | null {
  for (let index = 0; index < items.length; index++) {
    const { start, duration } = items[index];
    const end = start + duration;
    const inside = direction === 1 ? start <= time && time < end : start < time && time <= end;
    if (inside) return { index, start };
  }
  return null;
}

/** Starts of items placed back to back from 0 (files written before items had a start). */
export function packStarts(durations: number[]): number[] {
  let next = 0;
  return durations.map(duration => {
    const start = next;
    next += duration;
    return start;
  });
}

/**
 * A track as the editor keeps it: every item has a whole-frame start (an item without one starts
 * at the end of its predecessor), sorted by start, and an item that overlaps its predecessor moves
 * to the predecessor's end (rounded up to a whole frame, as durations may be fractional).
 */
export function normalizeTrack<T extends { start?: number; duration: number }>(
  items: T[],
): (T & { start: number })[] {
  let end = 0;
  const withStarts = items.map(item => {
    const start = item.start ?? end;
    end = start + item.duration;
    return { ...item, start };
  });
  const sorted = withStarts.sort((a, b) => a.start - b.start);
  let previousEnd = 0;
  return sorted.map(item => {
    const start = Math.max(Math.ceil(previousEnd), Math.round(Math.max(0, item.start)));
    previousEnd = start + item.duration;
    return { ...item, start };
  });
}

/**
 * The start an item of `duration` gets when it should start at `wanted` in `track` (whole frames,
 * not before 0). A wanted start inside another item moves to that item's end rounded up; then the
 * item stops at the next item (the latest whole-frame start that still fits). Null when no whole
 * frame in the gap there fits the item. `track` must be sorted by start. `ignoreId`: the item
 * itself when it moves within its track.
 */
export function placeItem(
  track: Placed[],
  duration: number,
  wanted: number,
  ignoreId?: string,
): number | null {
  const others = track.filter(item => item.id !== ignoreId);
  let start = Math.max(0, Math.round(wanted));
  const under = others.find(item => item.start <= start && start < item.start + item.duration);
  if (under) start = Math.ceil(under.start + under.duration);
  // the free gap around the start: [previousEnd, limit)
  const lowest = Math.ceil(
    Math.max(
      0,
      ...others
        .filter(item => item.start + item.duration <= start)
        .map(item => item.start + item.duration),
    ),
  );
  const next = others.find(item => item.start >= start);
  const limit = next ? next.start : Infinity;
  const highest = Math.floor(limit - duration);
  if (highest < lowest) return null;
  return Math.max(lowest, Math.min(start, highest));
}

/**
 * Moves `wanted` so that the item's left or right edge lies on the nearest target, if one is
 * within `threshold`; otherwise unchanged.
 */
export function snapStart(
  wanted: number,
  duration: number,
  targets: number[],
  threshold: number,
): number {
  let best: number | null = null;
  for (const target of targets) {
    for (const shift of [target - wanted, target - (wanted + duration)]) {
      if (Math.abs(shift) <= threshold && (best === null || Math.abs(shift) < Math.abs(best))) {
        best = shift;
      }
    }
  }
  return best === null ? wanted : wanted + best;
}
