/** Pure math of the track view: positions on the time axis, snapping and dragging. */
import type { IIIFTimeRange } from './model';
import { MIN_INTERVAL } from './timing-edit';

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** to the nearest 0.1 s */
export const snap = (seconds: number) => round(Math.round(seconds / MIN_INTERVAL) * MIN_INTERVAL);

/** position on the axis, in percent of its width */
export const percentOf = (seconds: number, duration: number) =>
  duration > 0 ? (seconds / duration) * 100 : 0;

/** seconds at a pixel offset of an axis `width` pixels wide, snapped and within the duration */
export const secondsAt = (x: number, width: number, duration: number) =>
  width > 0 ? snap(clamp((x / width) * duration, 0, duration)) : 0;

export type DragHandle = 'start' | 'end' | 'move';

/** An interval dragged by one of its ends or as a whole, snapped, within the duration. */
export const dragRange = (
  range: IIIFTimeRange,
  handle: DragHandle,
  deltaSeconds: number,
  duration: number,
): IIIFTimeRange => {
  if (handle === 'move') {
    const length = range.end - range.start;
    const start = snap(clamp(range.start + deltaSeconds, 0, duration - length));
    return { start, end: round(start + length) };
  }
  if (handle === 'start') {
    return {
      start: snap(clamp(range.start + deltaSeconds, 0, range.end - MIN_INTERVAL)),
      end: range.end,
    };
  }
  return {
    start: range.start,
    end: snap(clamp(range.end + deltaSeconds, range.start + MIN_INTERVAL, duration)),
  };
};

/** An instant dragged on the axis, snapped, within the duration. */
export const dragInstant = (time: number, deltaSeconds: number, duration: number) =>
  snap(clamp(time + deltaSeconds, 0, duration));

/** Marks of the axis: every 1 s up to 20 s, every 5 s up to 60 s, else every 10 s. */
export const axisTicks = (duration: number): number[] => {
  const step = duration <= 20 ? 1 : duration <= 60 ? 5 : 10;
  return Array.from({ length: Math.floor(duration / step) + 1 }, (_, index) => index * step);
};
