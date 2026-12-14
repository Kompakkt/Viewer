/**
 * Editing the timing of an imported IIIF Scene: reads it from the scene model, changes it with
 * the editing rules and applies it to a new model. Pure, so the rules can be tested on their own.
 */
import type { IIIFSceneModel, IIIFTimeRange } from './model';
import type { LanguageMap } from './types';

/** seconds: the shortest interval */
export const MIN_INTERVAL = 0.1;
/** seconds: the duration of a newly added timeline (unless an audio is longer) */
export const DEFAULT_DURATION = 10;

/** All timing of a Scene, by annotation id. Without a duration it holds no times. */
export interface IIIFSceneTiming {
  duration?: number;
  /** presence of models, lights and audio; absent: always present */
  during: Record<string, IIIFTimeRange>;
  comments: Record<string, { time?: number; during?: IIIFTimeRange }>;
  /** timed activating annotations: they run when the playhead reaches `start` */
  interactions: Record<string, IIIFTimeRange>;
}

/** The result of an edit, with notices of what the rules changed */
export interface TimingEdit {
  timing: IIIFSceneTiming;
  notices: string[];
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;
const limit = (seconds: number, duration: number) =>
  round(Math.min(Math.max(seconds, 0), duration));
const unchanged = (timing: IIIFSceneTiming): TimingEdit => ({ timing, notices: [] });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** An interval within the duration, start before end, at least MIN_INTERVAL long. */
const normalize = (range: IIIFTimeRange, duration: number): IIIFTimeRange => {
  let start = limit(range.start, duration);
  let end = limit(range.end, duration);
  if (end < start) [start, end] = [end, start];
  if (end - start < MIN_INTERVAL) {
    end = Math.min(start + MIN_INTERVAL, duration);
    start = Math.max(end - MIN_INTERVAL, 0);
  }
  return { start: round(start), end: round(end) };
};

/** Whether two timings hold the same times, whatever the order of their keys. */
export const sameTiming = (a: IIIFSceneTiming, b: IIIFSceneTiming): boolean => {
  const range = (x?: IIIFTimeRange, y?: IIIFTimeRange) =>
    x === undefined || y === undefined ? x === y : x.start === y.start && x.end === y.end;
  const record = <V>(
    x: Record<string, V>,
    y: Record<string, V>,
    equal: (p: V, q: V) => boolean,
  ) => {
    const keys = Object.keys(x);
    return keys.length === Object.keys(y).length && keys.every(k => k in y && equal(x[k], y[k]));
  };
  return (
    a.duration === b.duration &&
    record(a.during, b.during, range) &&
    record(a.interactions, b.interactions, range) &&
    record(a.comments, b.comments, (p, q) => p.time === q.time && range(p.during, q.during))
  );
};

export const timingOf = (model: IIIFSceneModel): IIIFSceneTiming => {
  const during: Record<string, IIIFTimeRange> = {};
  for (const item of [...model.models, ...model.lights, ...(model.audio ?? [])]) {
    if (item.during) during[item.annotationId] = { ...item.during };
  }
  const comments: IIIFSceneTiming['comments'] = {};
  for (const comment of model.comments) {
    if (comment.time === undefined && !comment.during) continue;
    comments[comment.annotationId] = {
      ...(comment.time !== undefined ? { time: comment.time } : {}),
      ...(comment.during ? { during: { ...comment.during } } : {}),
    };
  }
  const interactions: Record<string, IIIFTimeRange> = {};
  for (const interaction of model.interactions ?? []) {
    if (interaction.at) interactions[interaction.annotationId] = { ...interaction.at };
  }
  return {
    ...(model.duration ? { duration: model.duration } : {}),
    during,
    comments,
    interactions,
  };
};

/** A new model with the given timing; everything else is kept. */
export const withTiming = (model: IIIFSceneModel, timing: IIIFSceneTiming): IIIFSceneModel => {
  const timed = timing.duration !== undefined;
  const placed = <T extends { annotationId: string; during?: IIIFTimeRange }>(item: T): T => {
    const { during: _during, ...rest } = item;
    const during = timed ? timing.during[item.annotationId] : undefined;
    return (during ? { ...rest, during: { ...during } } : rest) as T;
  };
  const { duration: _duration, ...base } = model;
  return {
    ...base,
    ...(timed ? { duration: timing.duration } : {}),
    models: model.models.map(placed),
    lights: model.lights.map(placed),
    ...(model.audio ? { audio: model.audio.map(placed) } : {}),
    comments: model.comments.map(comment => {
      const { time: _time, during: _during, ...rest } = comment;
      const times = timed ? timing.comments[comment.annotationId] : undefined;
      return {
        ...rest,
        ...(times?.time !== undefined ? { time: times.time } : {}),
        ...(times?.during ? { during: { ...times.during } } : {}),
      };
    }),
    ...(model.interactions
      ? {
          interactions: model.interactions.map(interaction => {
            const { at: _at, ...rest } = interaction;
            const at = timed ? timing.interactions[interaction.annotationId] : undefined;
            return at ? { ...rest, at: { ...at } } : rest;
          }),
        }
      : {}),
  };
};

/**
 * Changes the duration (at least MIN_INTERVAL; other values are rejected without notice).
 * Open ends (reaching the old end) follow the new end. A shorter duration cuts intervals that
 * reach past it, makes intervals entirely beyond it never present (an empty interval at the end)
 * and moves comment and interaction times beyond it to the end.
 */
export const setDuration = (timing: IIIFSceneTiming, seconds: number): TimingEdit => {
  const old = timing.duration;
  if (old === undefined || !(Number.isFinite(seconds) && seconds >= MIN_INTERVAL))
    return unchanged(timing);
  const duration = round(seconds);
  let shortened = 0;
  let never = 0;
  let moved = 0;
  const resize = (range: IIIFTimeRange): IIIFTimeRange => {
    if (range.end === old && range.start < range.end && range.start < duration) {
      return { start: range.start, end: duration };
    }
    if (range.start >= duration) {
      if (range.start < range.end) never++;
      return { start: duration, end: duration };
    }
    if (range.end > duration) {
      shortened++;
      return { start: range.start, end: duration };
    }
    return range;
  };
  const moveTime = (time: number) => {
    if (time <= duration) return time;
    moved++;
    return duration;
  };
  const during = Object.fromEntries(
    Object.entries(timing.during).map(([id, range]) => [id, resize(range)]),
  );
  const comments = Object.fromEntries(
    Object.entries(timing.comments).map(([id, times]) => [
      id,
      {
        ...(times.time !== undefined ? { time: moveTime(times.time) } : {}),
        ...(times.during ? { during: resize(times.during) } : {}),
      },
    ]),
  );
  const interactions = Object.fromEntries(
    Object.entries(timing.interactions).map(([id, at]) => {
      const start = moveTime(at.start);
      return [id, { start, end: Math.min(Math.max(at.end, start), duration) }];
    }),
  );
  const notices = [
    ...(shortened ? [count(shortened, 'interval was shortened', 'intervals were shortened')] : []),
    ...(never ? [count(never, 'item is now never present', 'items are now never present')] : []),
    ...(moved ? [count(moved, 'time was moved to the end', 'times were moved to the end')] : []),
  ];
  return { timing: { duration, during, comments, interactions }, notices };
};

/** Gives an untimed Scene a timeline (no times yet); a timed one is unchanged. */
export const addDuration = (timing: IIIFSceneTiming, seconds: number): TimingEdit =>
  timing.duration !== undefined || !(Number.isFinite(seconds) && seconds >= MIN_INTERVAL)
    ? unchanged(timing)
    : {
        timing: { duration: round(seconds), during: {}, comments: {}, interactions: {} },
        notices: [],
      };

/** Removes the timeline and with it all times. */
export const removeDuration = (timing: IIIFSceneTiming): TimingEdit => {
  const timedInteractions = Object.keys(timing.interactions).length;
  return {
    timing: { during: {}, comments: {}, interactions: {} },
    notices: timedInteractions
      ? [
          count(
            timedInteractions,
            'timed interaction no longer runs without a timeline',
            'timed interactions no longer run without a timeline',
          ),
        ]
      : [],
  };
};

/** Presence of a model, light or audio; undefined: always present. */
export const setInterval = (
  timing: IIIFSceneTiming,
  id: string,
  range: IIIFTimeRange | undefined,
): TimingEdit => {
  const duration = timing.duration;
  if (duration === undefined) return unchanged(timing);
  const { [id]: _old, ...during } = timing.during;
  return {
    timing: { ...timing, during: range ? { ...during, [id]: normalize(range, duration) } : during },
    notices: [],
  };
};

/** The instant of a comment (selecting it moves the playhead there); undefined: none. */
export const setCommentTime = (
  timing: IIIFSceneTiming,
  id: string,
  seconds: number | undefined,
): TimingEdit => {
  const duration = timing.duration;
  if (duration === undefined) return unchanged(timing);
  const { time: _time, ...rest } = timing.comments[id] ?? {};
  return {
    timing: {
      ...timing,
      comments: {
        ...timing.comments,
        [id]: seconds === undefined ? rest : { ...rest, time: limit(seconds, duration) },
      },
    },
    notices: [],
  };
};

/**
 * The interval in which a comment is shown; undefined: always shown. A comment without an
 * instant gets the interval's start as its instant.
 */
export const setCommentInterval = (
  timing: IIIFSceneTiming,
  id: string,
  range: IIIFTimeRange | undefined,
): TimingEdit => {
  const duration = timing.duration;
  if (duration === undefined) return unchanged(timing);
  const { during: _during, ...rest } = timing.comments[id] ?? {};
  if (!range) {
    return { timing: { ...timing, comments: { ...timing.comments, [id]: rest } }, notices: [] };
  }
  const during = normalize(range, duration);
  return {
    timing: {
      ...timing,
      comments: {
        ...timing.comments,
        [id]: { time: rest.time ?? during.start, during },
      },
    },
    notices: [],
  };
};

/** When a timed interaction runs; its interval keeps its length (within the duration). */
export const setInteractionTime = (
  timing: IIIFSceneTiming,
  id: string,
  seconds: number,
): TimingEdit => {
  const duration = timing.duration;
  const old = timing.interactions[id];
  if (duration === undefined || !old) return unchanged(timing);
  const start = limit(seconds, duration);
  const end = round(Math.min(start + (old.end - old.start), duration));
  return {
    timing: { ...timing, interactions: { ...timing.interactions, [id]: { start, end } } },
    notices: [],
  };
};

/** The duration of a newly added timeline: DEFAULT_DURATION or the longest declared audio. */
export const defaultDuration = (model: IIIFSceneModel): number =>
  Math.max(DEFAULT_DURATION, ...(model.audio ?? []).map(item => item.source.duration ?? 0));

export type TimingRowKind = 'model' | 'light' | 'audio' | 'comment' | 'interaction';

/** A row of the IIIF sequence of the Sequence Editor (see iiif-sequence.ts) */
export interface TimingRow {
  id: string;
  kind: TimingRowKind;
  label: string;
  /** why the row cannot be edited */
  locked?: string;
}

const lastSegment = (id: string) => id.split(/[/#]/).filter(Boolean).at(-1) ?? id;
const firstLabel = (map?: LanguageMap) => (map ? Object.values(map)[0]?.[0] : undefined);

/** Rows of the IIIF sequence: models, lights, audio, comments and timed interactions. */
export const timingRows = (model: IIIFSceneModel): TimingRow[] => [
  ...model.models.map(item => ({
    id: item.annotationId,
    kind: 'model' as const,
    label: lastSegment(item.url),
  })),
  ...model.lights.map(item => ({
    id: item.annotationId,
    kind: 'light' as const,
    label: firstLabel(item.labelMap) ?? lastSegment(item.annotationId),
  })),
  ...(model.audio ?? []).map(item => ({
    id: item.annotationId,
    kind: 'audio' as const,
    label:
      firstLabel(item.labelMap) ?? firstLabel(item.source.label) ?? lastSegment(item.annotationId),
  })),
  ...model.comments.map(comment => ({
    id: comment.annotationId,
    kind: 'comment' as const,
    label: comment.title || lastSegment(comment.annotationId),
    ...(comment.anchorAnnotationId
      ? { locked: 'Anchored on another annotation: its time cannot be exported' }
      : {}),
  })),
  ...(model.interactions ?? [])
    .filter(interaction => interaction.at)
    .map(interaction => ({
      id: interaction.annotationId,
      kind: 'interaction' as const,
      label: lastSegment(interaction.annotationId),
    })),
];
