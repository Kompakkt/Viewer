// src/app/iiif/iiif-sequence.test.ts
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  iiifSequence,
  isIIIFItem,
  rowGroup,
  timingChange,
  type IIIFTimelineItem,
  withIIIFSequence,
} from './iiif-sequence';
import { parseManifest } from './parser';
import { timingOf, withTiming } from './timing-edit';

const EXAMPLE = join(
  import.meta.dir,
  '../../assets/iiif-interaction-examples/lightswitch-timeline/manifest.json',
);
const S =
  'https://raw.githubusercontent.com/Kompakkt/Viewer/main/src/assets/iiif-interaction-examples/lightswitch-timeline/scene/1';
const HUM = `${S}/anno/hum`;
const SWITCH = `${S}/anno/switch`;
const COMMENT = `${S}/anno/comment`;
const ON = `${S}/interaction/on`;
const OFF = `${S}/interaction/off`;

const example = () => parseManifest(JSON.parse(readFileSync(EXAMPLE, 'utf8')));
/** [kind, duration] of each item of each row */
const shape = (rows: IIIFTimelineItem[][]) =>
  rows.map(row => row.map(item => [item.kind, item.duration]));
const itemOf = (rows: IIIFTimelineItem[][], id: string) =>
  rows.flat().find(item => item.kind !== 'spacer' && item.annotationId === id)!;
const spacerOf = (rows: IIIFTimelineItem[][], id: string) =>
  rows.flat().find(item => item.kind === 'spacer' && item.rowOf.annotationId === id)!;

describe('iiifSequence', () => {
  test('one row per model, light, audio, comment and timed interaction', () => {
    const seq = iiifSequence(example());
    expect(seq.id).toBe('iiif-timeline');
    expect(seq.name).toBe('IIIF timeline');
    expect(seq.iiif).toEqual({ duration: 20 });
    expect(shape(seq.timelines)).toEqual([
      [['iiif-presence', 20]],
      [['iiif-presence', 20]],
      [['iiif-presence', 20]],
      [['iiif-presence', 20]],
      [
        ['spacer', 4],
        ['iiif-presence', 6],
      ],
      [
        ['spacer', 8],
        ['iiif-comment', 0.1],
      ],
      [
        ['spacer', 2],
        ['iiif-interaction', 1],
      ],
      [
        ['spacer', 12],
        ['iiif-interaction', 1],
      ],
    ]);
    expect(itemOf(seq.timelines, SWITCH)).toMatchObject({
      id: `iiif:${SWITCH}`,
      name: 'light_switch.glb',
      subject: 'model',
      start: 0,
      always: true,
    });
    expect(itemOf(seq.timelines, HUM)).toMatchObject({ name: 'hum', subject: 'audio', start: 4 });
    expect(spacerOf(seq.timelines, HUM)).toEqual({
      id: `iiif-spacer:${HUM}`,
      kind: 'spacer',
      name: 'Spacer',
      start: 0,
      duration: 4,
      rowOf: { annotationId: HUM, kind: 'presence' },
    });
    expect(itemOf(seq.timelines, COMMENT)).toMatchObject({ start: 8, time: 8, interval: false });
    expect(itemOf(seq.timelines, ON)).toMatchObject({ name: 'on', start: 2 });
  });

  test('never present, comment interval, comment without time, anchored comment', () => {
    const model = example();
    const edited = withTiming(model, {
      ...timingOf(model),
      during: { [HUM]: { start: 20, end: 20 } },
      comments: { [COMMENT]: { time: 9, during: { start: 8, end: 12 } } },
    });
    const seq = iiifSequence(edited);
    expect(shape([seq.timelines[4], seq.timelines[5]])).toEqual([
      [
        ['spacer', 20],
        ['iiif-presence', 0],
      ],
      [
        ['spacer', 8],
        ['iiif-comment', 4],
      ],
    ]);
    expect(itemOf(seq.timelines, COMMENT)).toMatchObject({ time: 9, interval: true, start: 8 });

    const untimedComment = withTiming(model, { ...timingOf(model), comments: {} });
    expect(shape([iiifSequence(untimedComment).timelines[5]])).toEqual([[['iiif-comment', 0]]]);

    const anchored = {
      ...model,
      comments: model.comments.map(c => ({ ...c, anchorAnnotationId: SWITCH })),
    };
    expect(itemOf(iiifSequence(anchored).timelines, COMMENT)).toMatchObject({
      locked: 'Anchored on another annotation: its time cannot be exported',
    });
  });

  test('a comment time at the end gets a shorter item', () => {
    const model = example();
    const atEnd = withTiming(model, {
      ...timingOf(model),
      comments: { [COMMENT]: { time: 19.95 } },
    });
    expect(itemOf(iiifSequence(atEnd).timelines, COMMENT).duration).toBe(0.05);
  });

  test('a scene without duration gives an empty IIIF sequence', () => {
    const seq = iiifSequence({ ...example(), duration: undefined });
    expect(seq.timelines).toEqual([]);
    expect(seq.iiif).toEqual({});
  });

  test('isIIIFItem and rowGroup', () => {
    const rows = iiifSequence(example()).timelines;
    expect(rows.flat().every(isIIIFItem)).toBe(true);
    expect(isIIIFItem({ kind: 'spacer' })).toBe(false);
    expect(isIIIFItem({ kind: 'sequence' })).toBe(false);
    expect(rows.map(rowGroup)).toEqual([
      'Models',
      'Lights',
      'Lights',
      'Audio',
      'Audio',
      'Comments',
      'Interactions',
      'Interactions',
    ]);
    expect(rowGroup([{ kind: 'sequence' }])).toBeUndefined();
  });
});

describe('timingChange', () => {
  const apply = (item: IIIFTimelineItem, edit: Parameters<typeof timingChange>[1]) =>
    timingChange(item, edit)!(timingOf(example()));
  const rows = () => iiifSequence(example()).timelines;

  test('presence: interval or always present', () => {
    expect(
      apply(itemOf(rows(), HUM), { kind: 'presence', range: { start: 6, end: 9 } }).timing.during[
        HUM
      ],
    ).toEqual({ start: 6, end: 9 });
    expect(apply(itemOf(rows(), HUM), { kind: 'presence' }).timing.during[HUM]).toBeUndefined();
    expect(
      apply(itemOf(rows(), SWITCH), { kind: 'presence', range: { start: 1, end: 30 } }).timing
        .during[SWITCH],
    ).toEqual({ start: 1, end: 20 });
  });

  test('comment: time and interval', () => {
    const comment = itemOf(rows(), COMMENT);
    expect(apply(comment, { kind: 'comment', time: 12 }).timing.comments[COMMENT]).toEqual({
      time: 12,
    });
    expect(
      apply(comment, { kind: 'comment', time: 9, range: { start: 8, end: 14 } }).timing.comments[
        COMMENT
      ],
    ).toEqual({ time: 9, during: { start: 8, end: 14 } });
    expect(apply(comment, { kind: 'comment' }).timing.comments[COMMENT]).toEqual({});
  });

  test('a locked comment cannot be changed', () => {
    const model = example();
    const anchored = {
      ...model,
      comments: model.comments.map(c => ({ ...c, anchorAnnotationId: SWITCH })),
    };
    expect(
      timingChange(itemOf(iiifSequence(anchored).timelines, COMMENT), { kind: 'comment', time: 3 }),
    ).toBeUndefined();
  });

  test('a spacer of a locked comment cannot be changed', () => {
    const model = example();
    const anchored = {
      ...model,
      comments: model.comments.map(c => ({ ...c, anchorAnnotationId: SWITCH })),
    };
    const rows = iiifSequence(anchored).timelines;
    expect(timingChange(spacerOf(rows, COMMENT), { kind: 'spacer', duration: 3 })).toBeUndefined();
  });

  test('interaction: runs at, keeping its length', () => {
    expect(
      apply(itemOf(rows(), OFF), { kind: 'interaction', start: 15 }).timing.interactions[OFF],
    ).toEqual({ start: 15, end: 16 });
  });

  test('a spacer moves the start of its row and keeps the length', () => {
    expect(
      apply(spacerOf(rows(), HUM), { kind: 'spacer', duration: 6 }).timing.during[HUM],
    ).toEqual({ start: 6, end: 12 });
    expect(
      apply(spacerOf(rows(), HUM), { kind: 'spacer', duration: 18 }).timing.during[HUM],
    ).toEqual({ start: 18, end: 20 });
    expect(
      apply(spacerOf(rows(), ON), { kind: 'spacer', duration: 5 }).timing.interactions[ON],
    ).toEqual({ start: 5, end: 6 });
    expect(
      apply(spacerOf(rows(), COMMENT), { kind: 'spacer', duration: 3 }).timing.comments[COMMENT],
    ).toEqual({ time: 3 });
  });

  test('a spacer of a comment with an interval moves interval and time together', () => {
    const model = example();
    const withInterval = withTiming(model, {
      ...timingOf(model),
      comments: { [COMMENT]: { time: 8, during: { start: 8, end: 12 } } },
    });
    const spacer = spacerOf(iiifSequence(withInterval).timelines, COMMENT);
    const change = timingChange(spacer, { kind: 'spacer', duration: 2 })!;
    expect(change(timingOf(withInterval)).timing.comments[COMMENT]).toEqual({
      time: 2,
      during: { start: 2, end: 6 },
    });
  });

  test('a comment spacer moved to the end takes the normalized interval start as its time', () => {
    const model = example();
    const withInterval = withTiming(model, {
      ...timingOf(model),
      comments: { [COMMENT]: { time: 8, during: { start: 8, end: 12 } } },
    });
    const spacer = spacerOf(iiifSequence(withInterval).timelines, COMMENT);
    const comment = timingChange(spacer, { kind: 'spacer', duration: 19.95 })!(
      timingOf(withInterval),
    ).timing.comments[COMMENT]!;
    expect(comment.during).toBeDefined();
    expect(comment.time).toBe(comment.during!.start);
  });

  test('an edit that does not fit the item kind gives no change', () => {
    expect(timingChange(itemOf(rows(), HUM), { kind: 'interaction', start: 3 })).toBeUndefined();
    expect(timingChange(itemOf(rows(), HUM), { kind: 'spacer', duration: 3 })).toBeUndefined();
  });
});

describe('withIIIFSequence', () => {
  type S = { id: string; iiif?: { duration?: number } };
  const fallback = (): S => ({ id: 'new' });
  const iiif: S = { id: 'iiif-timeline', iiif: { duration: 20 } };

  test('adds the IIIF sequence first and makes it active', () => {
    expect(withIIIFSequence<S>([{ id: 'a' }], 'a', iiif, fallback)).toEqual({
      sequences: [iiif, { id: 'a' }],
      activeId: 'iiif-timeline',
    });
  });

  test('replaces it after an edit and keeps the active sequence', () => {
    const edited: S = { id: 'iiif-timeline', iiif: { duration: 9 } };
    expect(withIIIFSequence<S>([iiif, { id: 'a' }], 'a', edited, fallback)).toEqual({
      sequences: [edited, { id: 'a' }],
      activeId: 'a',
    });
  });

  test('removes it when the scene is cleared; the first normal sequence becomes active', () => {
    expect(withIIIFSequence<S>([iiif, { id: 'a' }], 'iiif-timeline', undefined, fallback)).toEqual({
      sequences: [{ id: 'a' }],
      activeId: 'a',
    });
    expect(withIIIFSequence<S>([iiif], 'iiif-timeline', undefined, fallback)).toEqual({
      sequences: [{ id: 'new' }],
      activeId: 'new',
    });
  });
});
