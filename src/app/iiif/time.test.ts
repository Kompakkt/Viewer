import { describe, expect, test } from 'bun:test';
import { formatTimeFragment, parseTimeFragment, resolveTimeRange } from './time';

describe('parseTimeFragment', () => {
  test('reads start and end in seconds, npt and clock values', () => {
    expect(parseTimeFragment('t=2,5')).toEqual({ start: 2, end: 5 });
    expect(parseTimeFragment('t=npt:2.5,10')).toEqual({ start: 2.5, end: 10 });
    expect(parseTimeFragment('t=1:02.5,0:01:10')).toEqual({ start: 62.5, end: 70 });
  });

  test('reads open intervals and a whole fragment', () => {
    expect(parseTimeFragment('t=4')).toEqual({ start: 4 });
    expect(parseTimeFragment('t=,5')).toEqual({ start: 0, end: 5 });
    expect(parseTimeFragment('3,0,-2&t=30,60')).toEqual({ start: 30, end: 60 });
  });

  test('undefined without t=, null if unreadable', () => {
    expect(parseTimeFragment('3,0,-2')).toBeUndefined();
    expect(parseTimeFragment('t=soon')).toBeNull();
    expect(parseTimeFragment('t=1,2,3')).toBeNull();
    expect(parseTimeFragment('t=2,later')).toBeNull();
  });
});

describe('formatTimeFragment', () => {
  test('writes seconds, rounded to milliseconds', () => {
    expect(formatTimeFragment({ start: 2, end: 5 })).toBe('t=2,5');
    expect(formatTimeFragment({ start: 1 / 3, end: 20 })).toBe('t=0.333,20');
  });
});

describe('resolveTimeRange', () => {
  test('keeps an interval inside the duration', () => {
    const warnings: string[] = [];
    expect(resolveTimeRange({ start: 2, end: 5 }, 20, 'Annotation a', warnings)).toEqual({
      start: 2,
      end: 5,
    });
    expect(warnings).toEqual([]);
  });

  test('an open end lasts until the end of the Scene', () => {
    expect(resolveTimeRange({ start: 4 }, 20, 'Annotation a', [])).toEqual({ start: 4, end: 20 });
  });

  test('without a duration: always present, with a warning', () => {
    const warnings: string[] = [];
    expect(resolveTimeRange({ start: 30, end: 60 }, undefined, 'Annotation a', warnings)).toBe(
      undefined,
    );
    expect(warnings).toEqual([
      'Annotation a: placed in time (t=30,60) in a Scene without duration, always present',
    ]);
  });

  test('limits an interval to the duration, with a warning', () => {
    const warnings: string[] = [];
    expect(resolveTimeRange({ start: 15, end: 30 }, 20, 'Annotation a', warnings)).toEqual({
      start: 15,
      end: 20,
    });
    expect(warnings).toEqual([
      'Annotation a: time t=15,30 lies outside the Scene duration of 20 s and was limited to it',
    ]);
  });

  test('an interval that ends before it starts is empty, with a warning', () => {
    const warnings: string[] = [];
    expect(resolveTimeRange({ start: 8, end: 3 }, 20, 'Annotation a', warnings)).toEqual({
      start: 8,
      end: 8,
    });
    expect(warnings).toEqual(['Annotation a: time t=8,3 ends before it starts, never present']);
  });
});
