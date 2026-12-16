/**
 * The timeline of a IIIF Scene with a `duration` (IIIF Presentation 4.0): resources present only
 * during their `t=` interval, and activating annotations that run when the playhead reaches their
 * `scene#t=…` target. Pure: the state at any time is computed from the start (`stateAt`), so
 * seeking is the same as playing up to that time. `createTimelinePlayback` turns states into
 * effects, which the scene builder implements with Babylon.
 */
import type { IIIFAction, IIIFInteraction, IIIFSceneModel, IIIFTimeRange } from './model';

/** Lengths in seconds of what is only known once loaded; undefined: unknown (no end) */
export interface TimelineLengths {
  animation: (annotationId: string, name: string) => number | undefined;
  audio: (annotationId: string) => number | undefined;
}

/** A timed interaction runs at `time` (the start of its `at`). */
export interface TimedAction {
  time: number;
  interactionId: string;
}

export interface SceneTimeline {
  duration: number;
  /** painting annotations and comments limited in time, by annotation id */
  presence: ReadonlyMap<string, IIIFTimeRange>;
  /** timed interactions by time (document order for the same time) */
  actions: readonly TimedAction[];
  interactions: ReadonlyMap<string, IIIFInteraction>;
  /** models, lights and audio: shown unless `behavior: ["hidden"]` */
  initiallyShown: ReadonlyMap<string, boolean>;
  /** audio no interaction starts: it plays by itself from the start of its interval */
  autoAudio: ReadonlySet<string>;
  /** `timeMode: "loop"` */
  loopingAudio: ReadonlySet<string>;
  lengths: TimelineLengths;
}

export const buildTimeline = (
  model: IIIFSceneModel,
  lengths: TimelineLengths,
): SceneTimeline | undefined => {
  if (!model.duration) return undefined;
  const audio = model.audio ?? [];
  const interactions = model.interactions ?? [];
  const presence = new Map<string, IIIFTimeRange>();
  const initiallyShown = new Map<string, boolean>();
  for (const item of [...model.models, ...model.lights, ...audio]) {
    initiallyShown.set(item.annotationId, !item.hidden);
    if (item.during) presence.set(item.annotationId, item.during);
  }
  for (const comment of model.comments) {
    if (comment.during) presence.set(comment.annotationId, comment.during);
  }
  const startedByInteraction = new Set(
    interactions
      .flatMap(interaction => interaction.steps)
      .filter(step => !step.animation && step.actions.includes('start'))
      .map(step => step.annotationId),
  );
  return {
    duration: model.duration,
    presence,
    actions: interactions
      .filter(interaction => interaction.at)
      .map(interaction => ({
        time: interaction.at!.start,
        interactionId: interaction.annotationId,
      }))
      .sort((a, b) => a.time - b.time),
    interactions: new Map(interactions.map(interaction => [interaction.annotationId, interaction])),
    initiallyShown,
    autoAudio: new Set(audio.map(a => a.annotationId).filter(id => !startedByInteraction.has(id))),
    loopingAudio: new Set(audio.filter(a => a.timeMode === 'loop').map(a => a.annotationId)),
    lengths,
  };
};

/** An animation or audio as an action left it: where it was, and whether it runs on from there. */
export interface PlayState {
  /** started and not reset; a paused animation keeps its frame */
  active: boolean;
  playing: boolean;
  /** seconds into the animation or audio at `since` */
  position: number;
  /** timeline time (s) of `position` */
  since: number;
  /** 1 forwards; negative: backwards (animations) */
  speed: number;
  /** counts the actions on it, so a player sees each change */
  epoch: number;
}

export interface SceneState {
  /** shown or hidden by `behavior` and show/hide actions (presence is applied in resolveAt) */
  shown: Record<string, boolean>;
  enabled: Record<string, boolean>;
  /** by `animationKey(annotationId, name)` */
  animations: Record<string, PlayState & { annotationId: string; name: string }>;
  audio: Record<string, PlayState>;
}

export const animationKey = (annotationId: string, name: string) => `${annotationId}\n${name}`;

const IDLE: PlayState = {
  active: false,
  playing: false,
  position: 0,
  since: 0,
  speed: 1,
  epoch: 0,
};

/**
 * The state at the start. Animations and audio the timed interactions play are in it at rest, so
 * seeking back before an interaction puts them back to rest instead of leaving them as they were.
 */
const initialState = (timeline: SceneTimeline): SceneState => {
  const timedSteps = timeline.actions.flatMap(
    action => timeline.interactions.get(action.interactionId)?.steps ?? [],
  );
  const audio: Record<string, PlayState> = {};
  const animations: SceneState['animations'] = {};
  for (const step of timedSteps) {
    if (
      !step.actions.some(action => action === 'start' || action === 'stop' || action === 'reset')
    ) {
      continue;
    }
    if (step.animation) {
      const { name } = step.animation;
      animations[animationKey(step.annotationId, name)] = {
        ...IDLE,
        annotationId: step.annotationId,
        name,
      };
    } else {
      audio[step.annotationId] = IDLE;
    }
  }
  for (const id of timeline.autoAudio) {
    audio[id] = {
      ...IDLE,
      active: true,
      playing: true,
      since: timeline.presence.get(id)?.start ?? 0,
    };
  }
  return {
    shown: Object.fromEntries(timeline.initiallyShown),
    enabled: Object.fromEntries(
      [...timeline.interactions.values()].map(i => [i.annotationId, !i.disabled]),
    ),
    animations,
    audio,
  };
};

/** Seconds into it at time t: it runs on from `position` while playing, within its length or looping. */
const positionAt = (play: PlayState, t: number, length?: number, loop = false): number => {
  if (!play.playing) return play.position;
  const position = play.position + play.speed * Math.max(t - play.since, 0);
  if (length === undefined) return Math.max(position, 0);
  if (loop && length > 0) return ((position % length) + length) % length;
  return Math.min(Math.max(position, 0), length);
};

/** Whether it still runs at t: playing, begun, and not past its end (or beginning, backwards). */
const runsAt = (play: PlayState, t: number, length?: number, loop = false): boolean => {
  if (!play.playing || t < play.since) return false;
  if (loop || length === undefined) return true;
  const position = play.position + play.speed * (t - play.since);
  return play.speed >= 0 ? position < length : position > 0;
};

/**
 * start, stop or reset, as the interaction runner and Babylon do it: start goes on from where a
 * paused or running animation or audio is, and starts a finished or reset one over (from its end
 * when backwards); stop pauses it where it is, but leaves one that already ended on its own ended
 * (nothing is left to pause, so a later start begins again); reset returns it to its beginning.
 */
const changePlay = (
  play: PlayState,
  action: 'start' | 'stop' | 'reset',
  time: number,
  speed: number,
  length?: number,
  loop = false,
): PlayState => {
  const epoch = play.epoch + 1;
  if (action === 'reset') return { ...IDLE, epoch };
  const position = positionAt(play, time, length, loop);
  if (
    action === 'stop' &&
    play.playing &&
    time >= play.since &&
    !runsAt(play, time, length, loop)
  ) {
    return { ...play, epoch };
  }
  if (action === 'stop') return { ...play, playing: false, position, since: time, epoch };
  const goesOn = play.active && (!play.playing || runsAt(play, time, length, loop));
  const from = goesOn ? position : speed < 0 ? (length ?? 0) : 0;
  return { active: true, playing: true, position: from, since: time, speed, epoch };
};

/** Runs a timed interaction at `time` (if it is enabled) on a copy of the state. */
export const applyInteraction = (
  timeline: SceneTimeline,
  state: SceneState,
  interactionId: string,
  time: number,
): SceneState => {
  const interaction = timeline.interactions.get(interactionId);
  if (!interaction || !state.enabled[interactionId]) return state;
  const next: SceneState = {
    shown: { ...state.shown },
    enabled: { ...state.enabled },
    animations: { ...state.animations },
    audio: { ...state.audio },
  };
  for (const step of interaction.steps) {
    const id = step.annotationId;
    for (const action of step.actions as IIIFAction[]) {
      if (action === 'show' || action === 'hide') next.shown[id] = action === 'show';
      else if (action === 'enable') {
        if (timeline.interactions.has(id)) next.enabled[id] = true;
      } else if (action === 'disable') {
        if (timeline.interactions.has(id)) next.enabled[id] = false;
      } else if (step.animation) {
        const { name } = step.animation;
        const key = animationKey(id, name);
        const current = next.animations[key] ?? { ...IDLE, annotationId: id, name };
        next.animations[key] = {
          ...changePlay(
            current,
            action,
            time,
            step.animation.speed ?? 1,
            timeline.lengths.animation(id, name),
          ),
          annotationId: id,
          name,
        };
      } else {
        next.audio[id] = changePlay(
          next.audio[id] ?? IDLE,
          action,
          time,
          1,
          timeline.lengths.audio(id),
          timeline.loopingAudio.has(id),
        );
      }
    }
  }
  return next;
};

/** The state at time t: the timed actions up to and including t, from the start. */
export const stateAt = (timeline: SceneTimeline, t: number): SceneState =>
  timeline.actions
    .filter(action => action.time <= t)
    .reduce(
      (state, action) => applyInteraction(timeline, state, action.interactionId, action.time),
      initialState(timeline),
    );

/** The timed actions after t0, up to and including t1. */
export const dueActions = (timeline: SceneTimeline, t0: number, t1: number): TimedAction[] =>
  timeline.actions.filter(action => action.time > t0 && action.time <= t1);

/** Whether an annotation is present at t: within its interval (the last instant counts at the end). */
const isPresent = (timeline: SceneTimeline, id: string, t: number): boolean => {
  const range = timeline.presence.get(id);
  if (!range) return true;
  return (
    range.start < range.end &&
    t >= range.start &&
    (t < range.end || (range.end === timeline.duration && t === timeline.duration))
  );
};

/** An animation or audio at a time: where it is and whether it runs on. */
export interface ResolvedPlay {
  active: boolean;
  playing: boolean;
  position: number;
  speed: number;
  epoch: number;
}

/** What the scene shows at a time. */
export interface ResolvedState {
  /** models, lights and audio: shown and present */
  visible: Record<string, boolean>;
  /** comments limited in time: present */
  comments: Record<string, boolean>;
  enabled: Record<string, boolean>;
  animations: Record<string, ResolvedPlay & { annotationId: string; name: string }>;
  /** audio is silent outside its interval */
  audio: Record<string, ResolvedPlay>;
}

const resolvePlay = (
  play: PlayState,
  t: number,
  length?: number,
  loop = false,
  present = true,
): ResolvedPlay => ({
  active: play.active,
  playing: present && runsAt(play, t, length, loop),
  position: positionAt(play, t, length, loop),
  speed: play.speed,
  epoch: play.epoch,
});

export const resolveAt = (
  timeline: SceneTimeline,
  state: SceneState,
  t: number,
): ResolvedState => ({
  visible: Object.fromEntries(
    Object.entries(state.shown).map(([id, shown]) => [id, shown && isPresent(timeline, id, t)]),
  ),
  comments: Object.fromEntries(
    [...timeline.presence.keys()]
      .filter(id => !timeline.initiallyShown.has(id))
      .map(id => [id, isPresent(timeline, id, t)]),
  ),
  enabled: { ...state.enabled },
  animations: Object.fromEntries(
    Object.entries(state.animations).map(([key, play]) => [
      key,
      {
        ...resolvePlay(play, t, timeline.lengths.animation(play.annotationId, play.name)),
        annotationId: play.annotationId,
        name: play.name,
      },
    ]),
  ),
  audio: Object.fromEntries(
    Object.entries(state.audio).map(([id, play]) => [
      id,
      resolvePlay(
        play,
        t,
        timeline.lengths.audio(id),
        timeline.loopingAudio.has(id),
        isPresent(timeline, id, t),
      ),
    ]),
  ),
});

/** What a timeline does in the scene (the Babylon side, see the scene builder). */
export interface TimelineEffects {
  setVisible: (annotationId: string, visible: boolean) => void;
  setEnabled: (interactionId: string, enabled: boolean) => void;
  /** puts an animation at `play.position` (s) and lets it run on or keeps it there; inactive: reset */
  setAnimation: (annotationId: string, name: string, play: ResolvedPlay) => void;
  /** puts audio at `play.position` (s) and lets it play on or keeps it silent there */
  setAudio: (annotationId: string, play: ResolvedPlay) => void;
}

/** Plays a timeline: seeking applies the whole state, playing on applies what changed. */
export interface TimelinePlayback {
  readonly duration: number;
  /** comment annotation id → time the playhead moves to when the comment is selected */
  readonly commentTimes: ReadonlyMap<string, number>;
  time: () => number;
  /** comments outside their interval at the current time */
  hiddenComments: () => ReadonlySet<string>;
  /** moves the playhead (limited to 0…duration) and applies the state there */
  seek: (t: number) => void;
  /** plays (animations and audio run) or pauses (they stay where they are) */
  setRunning: (running: boolean) => void;
  /** plays on to t (limited to the duration): runs the due actions and applies what changed */
  advance: (t: number) => void;
}

const changedPlay = (a: ResolvedPlay | undefined, b: ResolvedPlay) =>
  !a ||
  a.active !== b.active ||
  a.playing !== b.playing ||
  a.speed !== b.speed ||
  a.epoch !== b.epoch;

export const createTimelinePlayback = (
  timeline: SceneTimeline,
  effects: TimelineEffects,
  commentTimes: ReadonlyMap<string, number> = new Map(),
): TimelinePlayback => {
  let time = 0;
  let running = false;
  let state = stateAt(timeline, 0);
  let resolved = resolveAt(timeline, state, 0);

  const paused = (play: ResolvedPlay): ResolvedPlay =>
    running ? play : { ...play, playing: false };

  /** Applies the animations and audio of `next`; with `prev`, only what changed since then. */
  const applyPlays = (next: ResolvedState, prev?: ResolvedState) => {
    for (const [key, play] of Object.entries(next.animations)) {
      if (!prev || changedPlay(prev.animations[key], play)) {
        effects.setAnimation(play.annotationId, play.name, paused(play));
      }
    }
    for (const [id, play] of Object.entries(next.audio)) {
      if (!prev || changedPlay(prev.audio[id], play)) effects.setAudio(id, paused(play));
    }
  };

  /** Applies `next`; with `prev`, only what changed since then. */
  const apply = (next: ResolvedState, prev?: ResolvedState) => {
    for (const [id, visible] of Object.entries(next.visible)) {
      if (!prev || prev.visible[id] !== visible) effects.setVisible(id, visible);
    }
    for (const [id, enabled] of Object.entries(next.enabled)) {
      if (!prev || prev.enabled[id] !== enabled) effects.setEnabled(id, enabled);
    }
    applyPlays(next, prev);
  };

  return {
    duration: timeline.duration,
    commentTimes,
    time: () => time,
    hiddenComments: () =>
      new Set(
        Object.entries(resolved.comments)
          .filter(([, present]) => !present)
          .map(([id]) => id),
      ),
    seek: t => {
      time = Math.min(Math.max(t, 0), timeline.duration);
      state = stateAt(timeline, time);
      resolved = resolveAt(timeline, state, time);
      apply(resolved);
    },
    setRunning: value => {
      running = value;
      resolved = resolveAt(timeline, state, time);
      // Only animations and sounds depend on `running`; leave what clicks did to visibility and
      // enabled flags alone.
      applyPlays(resolved);
    },
    advance: t => {
      const end = Math.min(Math.max(t, time), timeline.duration);
      for (const action of dueActions(timeline, time, end)) {
        state = applyInteraction(timeline, state, action.interactionId, action.time);
      }
      const next = resolveAt(timeline, state, end);
      apply(next, resolved);
      resolved = next;
      time = end;
    },
  };
};

/** `m:ss` of a time in seconds (whole seconds, rounded down). */
export const formatClock = (seconds: number): string => {
  const whole = Math.max(Math.floor(seconds), 0);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};
