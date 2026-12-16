/** Arithmetic of sequence playback in both directions (pure: no Angular, no Babylon). */

/** 1: forwards, -1: backwards */
export type Direction = 1 | -1;

/** the frames an animation group plays: from > to plays it backwards (Babylon swaps the speed) */
export type FrameRange = { from: number; to: number };

/**
 * The frames to play when a sequence item is entered at `position` (frames since the item's
 * start). The item maps its position p to the frame `reverse ? last − p : first + p`, kept inside
 * the animation [first, last]. Playing forwards runs to the frame of the item's end, playing
 * backwards to the frame of its start; this covers all four combinations of item and sequence
 * direction.
 */
export function itemFrameRange(args: {
  position: number;
  duration: number;
  first: number;
  last: number;
  reverse: boolean;
  direction: Direction;
}): FrameRange {
  const { position, duration, first, last, reverse, direction } = args;
  const frame = (p: number) => {
    const f = reverse ? last - p : first + p;
    return Math.min(last, Math.max(first, f));
  };
  const p = Math.min(duration, Math.max(0, position));
  return { from: frame(p), to: frame(direction === 1 ? duration : 0) };
}

/**
 * One step of backwards playback. A row below its total moves down by `step`; a row standing at
 * its end waits until the furthest playhead (`max(cursors) − step`) passes below its total and
 * follows it from then on. No cursor goes below 0; playback ends when all are at 0.
 */
export function stepCursorsBackwards(
  cursors: number[],
  totals: number[],
  step: number,
): { cursors: number[]; ended: boolean } {
  const playhead = Math.max(0, ...cursors) - step;
  const next = cursors.map((cursor, row) => {
    const total = totals[row] ?? 0;
    if (cursor < total) return Math.max(0, cursor - step);
    return Math.max(0, Math.min(total, playhead));
  });
  return { cursors: next, ended: next.every(cursor => cursor <= 0) };
}
