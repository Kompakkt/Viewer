// src/app/iiif/iiif-sequence.ts
/**
 * The timing of an imported IIIF Scene as a sequence of the Sequence Editor, and edits of that
 * sequence as timing changes (see timing-edit.ts). One row per model, light, audio, comment and
 * timed interaction: a spacer up to its start, then the item. Times are seconds. The scene model
 * stays the source of truth; the sequence is rebuilt from it after every edit. Pure.
 */
import type { IIIFSceneModel, IIIFTimeRange } from './model';
import {
  MIN_INTERVAL,
  setCommentInterval,
  setCommentTime,
  setInteractionTime,
  setInterval,
  timingOf,
  timingRows,
  type IIIFSceneTiming,
  type TimingEdit,
  type TimingRow,
} from './timing-edit';

export const IIIF_SEQUENCE_ID = 'iiif-timeline';
export const IIIF_SEQUENCE_NAME = 'IIIF timeline';

export type IIIFRowKind = 'presence' | 'comment' | 'interaction';

/** The item a spacer of an IIIF row leads up to */
export interface IIIFRowRef {
  annotationId: string;
  kind: IIIFRowKind;
  /** the row's item cannot be edited (anchored comment) */
  locked?: true;
}

/** seconds up to the start of its row's item */
export type IIIFSpacer = {
  id: string;
  kind: 'spacer';
  name: 'Spacer';
  start: 0;
  duration: number;
  rowOf: IIIFRowRef;
};

/** when a model, light or audio is present */
export type IIIFPresenceItem = {
  id: string;
  kind: 'iiif-presence';
  name: string;
  /** seconds */
  duration: number;
  start: number;
  annotationId: string;
  subject: 'model' | 'light' | 'audio';
  /** no interval: present the whole duration */
  always?: boolean;
};

/** when a comment is shown (interval), or its instant */
export type IIIFCommentItem = {
  id: string;
  kind: 'iiif-comment';
  name: string;
  duration: number;
  start: number;
  annotationId: string;
  time?: number;
  /** whether the item is the comment's interval (otherwise it marks its time) */
  interval: boolean;
  /** why it cannot be edited */
  locked?: string;
};

/** when a timed interaction runs */
export type IIIFInteractionItem = {
  id: string;
  kind: 'iiif-interaction';
  name: string;
  duration: number;
  start: number;
  annotationId: string;
};

export type IIIFTimelineItem =
  | IIIFSpacer
  | IIIFPresenceItem
  | IIIFCommentItem
  | IIIFInteractionItem;

export interface IIIFSequence {
  id: string;
  name: string;
  timelines: IIIFTimelineItem[][];
  /** marks the IIIF sequence; no duration: the scene has no timeline */
  iiif: { duration?: number };
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

const spacer = (
  annotationId: string,
  kind: IIIFRowKind,
  seconds: number,
  locked?: true,
): IIIFSpacer[] =>
  seconds > 0
    ? [
        {
          id: `iiif-spacer:${annotationId}`,
          kind: 'spacer',
          name: 'Spacer',
          start: 0,
          duration: round(seconds),
          rowOf: { annotationId, kind, ...(locked ? { locked } : {}) },
        },
      ]
    : [];

const rowItems = (
  row: TimingRow,
  timing: IIIFSceneTiming,
  duration: number,
): IIIFTimelineItem[] => {
  const base = { id: `iiif:${row.id}`, name: row.label, annotationId: row.id };
  if (row.kind === 'comment') {
    const times = timing.comments[row.id] ?? {};
    const locked = row.locked ? { locked: row.locked } : {};
    const lockedRow = row.locked ? true : undefined;
    const time = times.time !== undefined ? { time: times.time } : {};
    if (times.during) {
      const { start, end } = times.during;
      return [
        ...spacer(row.id, 'comment', start, lockedRow),
        {
          ...base,
          kind: 'iiif-comment',
          start,
          duration: round(end - start),
          interval: true,
          ...time,
          ...locked,
        },
      ];
    }
    if (times.time !== undefined) {
      return [
        ...spacer(row.id, 'comment', times.time, lockedRow),
        {
          ...base,
          kind: 'iiif-comment',
          start: times.time,
          duration: round(Math.min(MIN_INTERVAL, duration - times.time)),
          interval: false,
          ...time,
          ...locked,
        },
      ];
    }
    return [{ ...base, kind: 'iiif-comment', start: 0, duration: 0, interval: false, ...locked }];
  }
  if (row.kind === 'interaction') {
    const at = timing.interactions[row.id] ?? { start: 0, end: 0 };
    const length = Math.min(Math.max(at.end - at.start, MIN_INTERVAL), duration - at.start);
    return [
      ...spacer(row.id, 'interaction', at.start),
      { ...base, kind: 'iiif-interaction', start: at.start, duration: round(length) },
    ];
  }
  const range = timing.during[row.id];
  if (!range) {
    return [
      { ...base, kind: 'iiif-presence', subject: row.kind, start: 0, duration, always: true },
    ];
  }
  return [
    ...spacer(row.id, 'presence', range.start),
    {
      ...base,
      kind: 'iiif-presence',
      subject: row.kind,
      start: range.start,
      duration: round(range.end - range.start),
    },
  ];
};

/** The IIIF sequence of a scene: no rows without a duration. */
export const iiifSequence = (model: IIIFSceneModel): IIIFSequence => {
  const duration = model.duration;
  if (!duration) return { id: IIIF_SEQUENCE_ID, name: IIIF_SEQUENCE_NAME, timelines: [], iiif: {} };
  const timing = timingOf(model);
  return {
    id: IIIF_SEQUENCE_ID,
    name: IIIF_SEQUENCE_NAME,
    timelines: timingRows(model).map(row => rowItems(row, timing, duration)),
    iiif: { duration },
  };
};

/** What the edit dialog changed on an item of the IIIF sequence (seconds) */
export type IIIFItemEdit =
  /** no range: always present */
  | { kind: 'presence'; range?: IIIFTimeRange }
  /** no time: none; no range: no interval */
  | { kind: 'comment'; time?: number; range?: IIIFTimeRange }
  | { kind: 'interaction'; start: number }
  /** the start of the row's item */
  | { kind: 'spacer'; duration: number };

export type TimingChange = (timing: IIIFSceneTiming) => TimingEdit;

const chain =
  (...changes: TimingChange[]): TimingChange =>
  timing =>
    changes.reduce<TimingEdit>(
      (edit, change) => {
        const next = change(edit.timing);
        return { timing: next.timing, notices: [...edit.notices, ...next.notices] };
      },
      { timing, notices: [] },
    );

/** Moves the item of a row to start at `start`, keeping its length (within the duration). */
const moveRowTo =
  (row: IIIFRowRef, start: number): TimingChange =>
  timing => {
    const id = row.annotationId;
    if (row.kind === 'interaction') return setInteractionTime(timing, id, start);
    if (row.kind === 'presence') {
      const range = timing.during[id];
      if (!range) return { timing, notices: [] };
      return setInterval(timing, id, { start, end: start + (range.end - range.start) });
    }
    const comment = timing.comments[id] ?? {};
    const during = comment.during;
    if (!during) return setCommentTime(timing, id, start);
    return chain(
      t => setCommentInterval(t, id, { start, end: start + (during.end - during.start) }),
      // the interval start as normalized by setCommentInterval (it may be clamped near the end)
      t =>
        setCommentTime(
          t,
          id,
          comment.time === during.start ? t.comments[id]?.during?.start : comment.time,
        ),
    )(timing);
  };

/** The timing change of an edit of an IIIF item; undefined: the edit does not apply to it. */
export const timingChange = (
  item: IIIFTimelineItem,
  edit: IIIFItemEdit,
): TimingChange | undefined => {
  if (item.kind === 'spacer') {
    if (item.rowOf.locked) return undefined;
    return edit.kind === 'spacer' ? moveRowTo(item.rowOf, edit.duration) : undefined;
  }
  if (item.kind === 'iiif-presence' && edit.kind === 'presence') {
    return timing => setInterval(timing, item.annotationId, edit.range);
  }
  if (item.kind === 'iiif-comment' && edit.kind === 'comment' && !item.locked) {
    return chain(
      timing => setCommentInterval(timing, item.annotationId, edit.range),
      timing => setCommentTime(timing, item.annotationId, edit.time),
    );
  }
  if (item.kind === 'iiif-interaction' && edit.kind === 'interaction') {
    return timing => setInteractionTime(timing, item.annotationId, edit.start);
  }
  return undefined;
};

/** Whether an item of the Sequence Editor belongs to the IIIF sequence */
export const isIIIFItem = (item: { kind: string; rowOf?: unknown }): boolean =>
  item.kind.startsWith('iiif-') || (item.kind === 'spacer' && !!item.rowOf);

const GROUPS = {
  model: 'Models',
  light: 'Lights',
  audio: 'Audio',
  comment: 'Comments',
  interaction: 'Interactions',
} as const;

/** The group of an IIIF row (by its item); undefined for rows of normal sequences */
export const rowGroup = (
  row: readonly { kind: string; subject?: string }[],
): (typeof GROUPS)[keyof typeof GROUPS] | undefined => {
  const item = row.find(entry => entry.kind.startsWith('iiif-'));
  if (!item) return undefined;
  if (item.kind === 'iiif-presence') return GROUPS[item.subject as 'model' | 'light' | 'audio'];
  return item.kind === 'iiif-comment' ? GROUPS.comment : GROUPS.interaction;
};

/**
 * The sequence list with the IIIF sequence in step with the scene: added first (and made active)
 * after an import, replaced after an edit, removed when the scene is cleared (the first normal
 * sequence becomes active; `fallback` makes one if none is left).
 */
export const withIIIFSequence = <S extends { id: string; iiif?: unknown }>(
  sequences: S[],
  activeId: string,
  iiif: S | undefined,
  fallback: () => S,
): { sequences: S[]; activeId: string } => {
  const others = sequences.filter(sequence => !sequence.iiif);
  if (!iiif) {
    const rest = others.length ? others : [fallback()];
    return { sequences: rest, activeId: rest.some(s => s.id === activeId) ? activeId : rest[0].id };
  }
  const had = sequences.some(sequence => sequence.iiif);
  return { sequences: [iiif, ...others], activeId: had ? activeId : iiif.id };
};
