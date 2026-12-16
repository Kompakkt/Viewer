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

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * The item under `time` in a track whose items have these durations, and the frame it starts at.
 * Forwards an item covers [start, end), backwards (start, end]. At or past the end of the track:
 * the last item. An empty track has none.
 */
export function trackPosition(
  durations: number[],
  time: number,
  direction: Direction,
): { index: number; start: number } | null {
  if (durations.length === 0) return null;
  let start = 0;
  for (let index = 0; index < durations.length; index++) {
    const end = start + durations[index];
    if (direction === 1 ? time < end : time <= end) return { index, start };
    start = end;
  }
  const last = durations.length - 1;
  return { index: last, start: start - durations[last] };
}

/**
 * Step between labelled ticks of a ruler spanning `units` on `widthPx` pixels: the smallest of
 * 1, 2, 5 × 10^k that is at least `minStep` and keeps the ticks `minLabelPx` apart. Without a
 * width yet, one step over everything.
 */
export function rulerStep(
  units: number,
  widthPx: number,
  minLabelPx: number,
  minStep: number,
): number {
  if (!(units > 0)) return minStep;
  if (!(widthPx > 0)) return Math.max(minStep, units);
  const minUnits = (minLabelPx * units) / widthPx;
  for (let exp = Math.floor(Math.log10(minStep)); ; exp++) {
    for (const lead of [1, 2, 5]) {
      const step = round6(lead * 10 ** exp);
      if (step >= minStep && step >= minUnits) return step;
    }
  }
}

/** Step of the unlabelled ticks: a fifth of `step` (a quarter for 2 × 10^k); none below `minStep`. */
export function minorStep(step: number, minStep: number): number | null {
  const lead = Math.round(step / 10 ** Math.floor(Math.log10(step)));
  const minor = round6(step / (lead === 2 ? 4 : 5));
  return minor >= minStep ? minor : null;
}

/** Pixels to frames or seconds, where `widthPx` pixels show `units`. */
export function pxToUnits(px: number, widthPx: number, units: number): number {
  return widthPx > 0 ? (px / widthPx) * units : 0;
}
