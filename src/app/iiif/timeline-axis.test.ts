import { describe, expect, test } from 'bun:test';
import { axisTicks, dragInstant, dragRange, percentOf, secondsAt, snap } from './timeline-axis';

describe('timeline axis', () => {
  test('snaps to 0.1 s', () => {
    expect(snap(4.04)).toBe(4);
    expect(snap(4.06)).toBe(4.1);
    expect(snap(0.30000000000000004)).toBe(0.3);
  });

  test('percent and seconds', () => {
    expect(percentOf(5, 20)).toBe(25);
    expect(percentOf(5, 0)).toBe(0);
    expect(secondsAt(100, 400, 20)).toBe(5);
    expect(secondsAt(-10, 400, 20)).toBe(0);
    expect(secondsAt(500, 400, 20)).toBe(20);
    expect(secondsAt(10, 0, 20)).toBe(0);
  });

  test('dragging a bar end keeps at least 0.1 s', () => {
    const range = { start: 4, end: 10 };
    expect(dragRange(range, 'start', 1.04, 20)).toEqual({ start: 5, end: 10 });
    expect(dragRange(range, 'start', 9, 20)).toEqual({ start: 9.9, end: 10 });
    expect(dragRange(range, 'start', -9, 20)).toEqual({ start: 0, end: 10 });
    expect(dragRange(range, 'end', 20, 20)).toEqual({ start: 4, end: 20 });
    expect(dragRange(range, 'end', -9, 20)).toEqual({ start: 4, end: 4.1 });
  });

  test('moving a bar keeps its length within the duration', () => {
    const range = { start: 4, end: 10 };
    expect(dragRange(range, 'move', 2.02, 20)).toEqual({ start: 6, end: 12 });
    expect(dragRange(range, 'move', 30, 20)).toEqual({ start: 14, end: 20 });
    expect(dragRange(range, 'move', -30, 20)).toEqual({ start: 0, end: 6 });
  });

  test('dragging an instant', () => {
    expect(dragInstant(8, 1.26, 20)).toBe(9.3);
    expect(dragInstant(8, 30, 20)).toBe(20);
    expect(dragInstant(8, -30, 20)).toBe(0);
  });

  test('ticks: every second up to 20 s, every 5 s up to 60 s, then every 10 s', () => {
    expect(axisTicks(3)).toEqual([0, 1, 2, 3]);
    expect(axisTicks(30)).toEqual([0, 5, 10, 15, 20, 25, 30]);
    expect(axisTicks(95)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  });
});
