/** An item that can be trimmed or split: a spacer, or an animation item with its trims. */
export type Trimmable = {
  start: number;
  duration: number;
  speed?: number;
  reverse?: boolean;
  trimStart?: number;
  trimEnd?: number;
};

export type Edge = 'left' | 'right';

/** Where an item lies and which animation frames it leaves out. */
export type TrimResult = { start: number; duration: number; trimStart: number; trimEnd: number };

/** End of the item before and start of the item after (0 and Infinity when there is none). */
export type Neighbours = { previousEnd: number; nextStart: number };

/** shortest item on the time axis, in frames */
const MIN_LENGTH = 1;

const clean = (value: number) => Math.max(0, Math.round(value * 1e6) / 1e6);

/** The trims at the left (head) and right (tail) edge on the time axis. */
function edges(item: Trimmable) {
  const trimStart = item.trimStart ?? 0;
  const trimEnd = item.trimEnd ?? 0;
  return item.reverse ? { head: trimEnd, tail: trimStart } : { head: trimStart, tail: trimEnd };
}

function result(
  item: Trimmable,
  start: number,
  end: number,
  head: number,
  tail: number,
): TrimResult {
  const h = clean(head);
  const t = clean(tail);
  return {
    start,
    duration: end - start,
    trimStart: item.reverse ? t : h,
    trimEnd: item.reverse ? h : t,
  };
}

/**
 * Drags one edge of an item to `wanted` (frames). The left edge keeps the content in place: the
 * item starts at a whole frame and its head trim changes by the frames it gains or loses. The
 * right edge changes the tail trim. Limits: the neighbours, a length of at least one frame, and
 * (with content) the animation itself — trims never go below 0. Null when nothing fits.
 */
export function trimEdge(
  item: Trimmable,
  edge: Edge,
  wanted: number,
  neighbours: Neighbours,
  hasContent: boolean,
): TrimResult | null {
  const speed = item.speed ?? 1;
  const { head, tail } = edges(item);
  const end = item.start + item.duration;
  if (edge === 'left') {
    const lowest = Math.max(
      0,
      Math.ceil(neighbours.previousEnd),
      hasContent ? Math.ceil(item.start - head / speed - 1e-9) : 0,
    );
    const highest = Math.floor(end - MIN_LENGTH + 1e-9);
    if (highest < lowest) return null;
    const start = Math.min(highest, Math.max(lowest, Math.round(wanted)));
    return result(item, start, end, hasContent ? head - (item.start - start) * speed : 0, tail);
  }
  const lowest = item.start + MIN_LENGTH;
  const highest = Math.min(neighbours.nextStart, hasContent ? end + tail / speed : Infinity);
  if (highest < lowest) return null;
  const newEnd = Math.min(highest, Math.max(lowest, Math.round(wanted)));
  return result(item, item.start, newEnd, head, hasContent ? tail - (newEnd - end) * speed : 0);
}

/**
 * Splits an item at the whole frame nearest to `at` into two parts that play on seamlessly. Both
 * parts are at least one frame long, else null.
 */
export function splitAt(
  item: Trimmable,
  at: number,
  hasContent: boolean,
): [TrimResult, TrimResult] | null {
  const cut = Math.round(at);
  const end = item.start + item.duration;
  if (cut - item.start < MIN_LENGTH || end - cut < MIN_LENGTH - 1e-9) return null;
  const speed = item.speed ?? 1;
  const { head, tail } = edges(item);
  const firstFrames = hasContent ? (cut - item.start) * speed : 0;
  const secondFrames = hasContent ? (end - cut) * speed : 0;
  return [
    result(item, item.start, cut, hasContent ? head : 0, hasContent ? tail + secondFrames : 0),
    result(item, cut, end, hasContent ? head + firstFrames : 0, hasContent ? tail : 0),
  ];
}
