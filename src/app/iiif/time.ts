/** Media fragment times (`t=…`) of IIIF targets, in seconds (IIIF Presentation 4.0). */
import type { IIIFTimeRange } from './model';

/** A `t=` value as written: its start, and its end if given. */
export interface RawTime {
  start: number;
  end?: number;
}

/** Seconds of a clock value: `12.5`, `1:02.5` or `0:01:02.5`; undefined if unreadable. */
const clockSeconds = (text: string): number | undefined => {
  if (!/^\d+(\.\d+)?$|^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(text)) return undefined;
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
};

/**
 * The time of a media fragment: `t=10,20`, `t=npt:10,20`, `t=10` (open end) or `t=,20`. `value`
 * may be a whole URL fragment (`x,y,z&t=10,20`) or the value of a FragmentSelector. Undefined
 * without `t=`; null if the `t=` part is unreadable.
 */
export const parseTimeFragment = (value: string): RawTime | null | undefined => {
  const part = value.split('&').find(p => p.startsWith('t='));
  if (part === undefined) return undefined;
  const [startText = '', endText = '', ...rest] = part.slice(2).replace(/^npt:/, '').split(',');
  if (rest.length) return null;
  const start = startText === '' ? 0 : clockSeconds(startText);
  const end = endText === '' ? undefined : clockSeconds(endText);
  if (start === undefined || (endText !== '' && end === undefined)) return null;
  return end === undefined ? { start } : { start, end };
};

const formatSeconds = (seconds: number) => String(Math.round(seconds * 1000) / 1000);

/** `t=start,end` of an interval, in seconds. */
export const formatTimeFragment = (range: IIIFTimeRange): string =>
  `t=${formatSeconds(range.start)},${formatSeconds(range.end)}`;

/**
 * The interval of an annotation (`what`, e.g. "Annotation <id>") in a Scene: `raw` limited to the
 * Scene's duration, an open end lasting until the end of the Scene. In a Scene without a duration a
 * time is an error in IIIF 4.0: the annotation is always present (undefined). An interval that ends
 * before it starts is empty (start = end): the annotation is never present. Each case is reported in
 * `warnings`.
 */
export const resolveTimeRange = (
  raw: RawTime,
  duration: number | undefined,
  what: string,
  warnings: string[],
): IIIFTimeRange | undefined => {
  const text = `t=${formatSeconds(raw.start)}${raw.end === undefined ? '' : `,${formatSeconds(raw.end)}`}`;
  if (duration === undefined) {
    warnings.push(`${what}: placed in time (${text}) in a Scene without duration, always present`);
    return undefined;
  }
  const limit = (seconds: number) => Math.min(Math.max(seconds, 0), duration);
  const end = raw.end ?? duration;
  if (end < raw.start) {
    warnings.push(`${what}: time ${text} ends before it starts, never present`);
    return { start: limit(raw.start), end: limit(raw.start) };
  }
  const range = { start: limit(raw.start), end: limit(end) };
  if (range.start !== raw.start || range.end !== end) {
    warnings.push(
      `${what}: time ${text} lies outside the Scene duration of ${formatSeconds(duration)} s and was limited to it`,
    );
  }
  return range;
};
