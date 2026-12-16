import { describe, expect, test } from 'bun:test';
import type { IIIFInteraction, IIIFSceneModel } from './model';
import {
  applyInteraction,
  buildTimeline,
  createTimelinePlayback,
  dueActions,
  formatClock,
  resolveAt,
  stateAt,
  type ResolvedPlay,
  type SceneTimeline,
} from './timeline';

const LENGTHS = {
  animation: (_id: string, name: string) => (name === 'Switch' ? 1 : undefined),
  audio: (id: string) => (id === 'hum' ? 2 : id === 'click' ? 0.5 : undefined),
};

const timed = (
  id: string,
  start: number,
  steps: IIIFInteraction['steps'],
  disabled = false,
): IIIFInteraction => ({
  annotationId: id,
  targets: [],
  disabled,
  steps,
  at: { start, end: start },
});

/** A switch: light on at 2 s (switch animation, click), off at 12 s; a hum present 4–10 s. */
const sceneModel = (): IIIFSceneModel => ({
  manifestId: 'm',
  label: 'Timeline',
  sceneId: 'scene',
  duration: 20,
  models: [{ annotationId: 'switch', url: 'switch.glb', transforms: [] }],
  canvases: [],
  cameras: [],
  lights: [{ annotationId: 'light', kind: 'point', hidden: true, transforms: [] }],
  audio: [
    {
      annotationId: 'hum',
      kind: 'point',
      source: { id: 'hum.wav', duration: 2 },
      transforms: [],
      timeMode: 'loop',
      during: { start: 4, end: 10 },
    },
    { annotationId: 'click', kind: 'point', source: { id: 'click.wav' }, transforms: [] },
  ],
  comments: [
    {
      annotationId: 'note',
      title: 'Note',
      description: '',
      point: { x: 0, y: 0, z: 0 },
      during: { start: 8, end: 12 },
      time: 8,
    },
  ],
  interactions: [
    timed('on', 2, [
      { annotationId: 'light', actions: ['show'] },
      { annotationId: 'switch', actions: ['start'], animation: { name: 'Switch', speed: 1 } },
      { annotationId: 'click', actions: ['reset', 'start'] },
    ]),
    timed('off', 12, [
      { annotationId: 'light', actions: ['hide'] },
      { annotationId: 'switch', actions: ['start'], animation: { name: 'Switch', speed: -1 } },
      { annotationId: 'click', actions: ['reset', 'start'] },
    ]),
  ],
  warnings: [],
});

const timeline = (): SceneTimeline => buildTimeline(sceneModel(), LENGTHS)!;
const SWITCH = 'switch\nSwitch';

describe('buildTimeline', () => {
  test('only Scenes with a duration have a timeline', () => {
    expect(buildTimeline({ ...sceneModel(), duration: undefined }, LENGTHS)).toBeUndefined();
  });

  test('collects presence, timed actions in time order, and audio that plays by itself', () => {
    const t = timeline();
    expect(t.duration).toBe(20);
    expect([...t.presence]).toEqual([
      ['hum', { start: 4, end: 10 }],
      ['note', { start: 8, end: 12 }],
    ]);
    expect(t.actions).toEqual([
      { time: 2, interactionId: 'on' },
      { time: 12, interactionId: 'off' },
    ]);
    expect([...t.autoAudio]).toEqual(['hum']);
  });
});

describe('stateAt and resolveAt', () => {
  test('before any action: the light is off, the hum waits for its interval', () => {
    const t = timeline();
    const r = resolveAt(t, stateAt(t, 1), 1);
    expect(r.visible).toEqual({ switch: true, light: false, hum: false, click: true });
    expect(r.audio['hum']).toMatchObject({ playing: false, position: 0 });
    expect(r.animations).toEqual({
      [SWITCH]: {
        active: false,
        playing: false,
        position: 0,
        speed: 1,
        epoch: 0,
        annotationId: 'switch',
        name: 'Switch',
      },
    });
    expect(r.audio['click']).toMatchObject({ active: false, playing: false });
    expect(r.comments).toEqual({ note: false });
  });

  test('after the "on" action: light on, switch animation runs and ends, click plays once', () => {
    const t = timeline();
    const at = (time: number) => resolveAt(t, stateAt(t, time), time);
    expect(at(2.5).visible['light']).toBe(true);
    expect(at(2.5).animations[SWITCH]).toMatchObject({
      active: true,
      playing: true,
      position: 0.5,
    });
    expect(at(3.5).animations[SWITCH]).toMatchObject({ active: true, playing: false, position: 1 });
    expect(at(2.25).audio['click']).toMatchObject({ playing: true, position: 0.25 });
    expect(at(3).audio['click']).toMatchObject({ playing: false, position: 0.5 });
  });

  test('looping audio inside its interval, silent after it', () => {
    const t = timeline();
    const at = (time: number) => resolveAt(t, stateAt(t, time), time);
    expect(at(5).visible['hum']).toBe(true);
    expect(at(5).audio['hum']).toMatchObject({ playing: true, position: 1 });
    expect(at(7.5).audio['hum'].position).toBeCloseTo(1.5);
    expect(at(10).visible['hum']).toBe(false);
    expect(at(10).audio['hum'].playing).toBe(false);
  });

  test('the "off" action plays the switch backwards from its end; the comment is shown 8–12 s', () => {
    const t = timeline();
    const at = (time: number) => resolveAt(t, stateAt(t, time), time);
    expect(at(12.5).visible['light']).toBe(false);
    expect(at(12.5).animations[SWITCH]).toMatchObject({ playing: true, speed: -1, position: 0.5 });
    expect(at(14).animations[SWITCH]).toMatchObject({ playing: false, position: 0 });
    expect(at(9).comments).toEqual({ note: true });
    expect(at(12).comments).toEqual({ note: false });
  });

  test('an action at 0 is part of the state at 0; a disabled interaction does not run', () => {
    const model = sceneModel();
    model.interactions = [
      timed('start', 0, [{ annotationId: 'light', actions: ['show'] }]),
      timed('never', 1, [{ annotationId: 'light', actions: ['hide'] }], true),
    ];
    const t = buildTimeline(model, LENGTHS)!;
    expect(resolveAt(t, stateAt(t, 0), 0).visible['light']).toBe(true);
    expect(resolveAt(t, stateAt(t, 5), 5).visible['light']).toBe(true);
  });

  test('enable and disable: a later interaction runs only while enabled', () => {
    const model = sceneModel();
    model.interactions = [
      timed('enabler', 1, [{ annotationId: 'later', actions: ['enable'] }]),
      timed('later', 3, [{ annotationId: 'light', actions: ['show'] }], true),
    ];
    const t = buildTimeline(model, LENGTHS)!;
    expect(stateAt(t, 2).enabled).toEqual({ enabler: true, later: true });
    expect(resolveAt(t, stateAt(t, 4), 4).visible['light']).toBe(true);
  });

  test('stop pauses an animation where it is; start goes on from there', () => {
    const model = sceneModel();
    model.interactions = [
      timed('go', 1, [
        { annotationId: 'switch', actions: ['start'], animation: { name: 'Switch' } },
      ]),
      timed('halt', 1.4, [
        { annotationId: 'switch', actions: ['stop'], animation: { name: 'Switch' } },
      ]),
      timed('on', 5, [
        { annotationId: 'switch', actions: ['start'], animation: { name: 'Switch' } },
      ]),
    ];
    const t = buildTimeline(model, LENGTHS)!;
    const at = (time: number) => resolveAt(t, stateAt(t, time), time);
    expect(at(3).animations[SWITCH]).toMatchObject({ playing: false, active: true });
    expect(at(3).animations[SWITCH].position).toBeCloseTo(0.4);
    expect(at(5.3).animations[SWITCH].position).toBeCloseTo(0.7);
  });
});

describe('stop after a natural end', () => {
  test('a later start plays from the beginning again', () => {
    const model = sceneModel();
    const animation = { name: 'Switch' };
    model.interactions = [
      timed('go', 1, [
        { annotationId: 'switch', actions: ['start'], animation },
        { annotationId: 'click', actions: ['start'] },
      ]),
      timed('halt', 5, [
        { annotationId: 'switch', actions: ['stop'], animation },
        { annotationId: 'click', actions: ['stop'] },
      ]),
      timed('again', 6, [
        { annotationId: 'switch', actions: ['start'], animation },
        { annotationId: 'click', actions: ['start'] },
      ]),
    ];
    const t = buildTimeline(model, LENGTHS)!;
    const at = (time: number) => resolveAt(t, stateAt(t, time), time);
    expect(at(5.5).animations[SWITCH]).toMatchObject({ playing: false, position: 1 });
    expect(at(5.5).audio['click']).toMatchObject({ playing: false, position: 0.5 });
    expect(at(6.2).animations[SWITCH]).toMatchObject({ playing: true });
    expect(at(6.2).animations[SWITCH].position).toBeCloseTo(0.2);
    expect(at(6.2).audio['click']).toMatchObject({ playing: true });
    expect(at(6.2).audio['click'].position).toBeCloseTo(0.2);
  });
});

describe('stop before it began', () => {
  test('a stop on auto audio before its interval keeps it silent', () => {
    const model = sceneModel();
    model.interactions = [timed('quiet', 2, [{ annotationId: 'hum', actions: ['stop'] }])];
    const t = buildTimeline(model, LENGTHS)!;
    const r = resolveAt(t, stateAt(t, 5), 5);
    expect(r.audio['hum']).toMatchObject({ playing: false, position: 0 });
  });
});

describe('dueActions', () => {
  test('returns the actions in (t0, t1]', () => {
    const t = timeline();
    expect(dueActions(t, 0, 2).map(a => a.interactionId)).toEqual(['on']);
    expect(dueActions(t, 2, 11.9)).toEqual([]);
    expect(dueActions(t, 11.9, 20).map(a => a.interactionId)).toEqual(['off']);
  });
});

describe('createTimelinePlayback', () => {
  /** Effects that keep the last value applied per resource */
  const recorder = () => {
    const visible: Record<string, boolean> = {};
    const enabled: Record<string, boolean> = {};
    const plays: Record<string, ResolvedPlay> = {};
    let calls = 0;
    return {
      visible,
      enabled,
      plays,
      calls: () => calls,
      effects: {
        setVisible: (id: string, value: boolean) => {
          calls++;
          visible[id] = value;
        },
        setEnabled: (id: string, value: boolean) => {
          calls++;
          enabled[id] = value;
        },
        setAnimation: (id: string, name: string, play: ResolvedPlay) => {
          calls++;
          plays[`${id}\n${name}`] = play;
        },
        setAudio: (id: string, play: ResolvedPlay) => {
          calls++;
          plays[id] = play;
        },
      },
    };
  };
  const discrete = (plays: Record<string, ResolvedPlay>) =>
    Object.fromEntries(
      Object.entries(plays).map(([key, p]) => [key, [p.active, p.playing, p.speed, p.epoch]]),
    );

  test('playing in ticks ends in the same state as seeking there', () => {
    for (const end of [1, 2, 2.6, 4.2, 9.99, 12.3, 20]) {
      const played = recorder();
      const playback = createTimelinePlayback(timeline(), played.effects);
      playback.seek(0);
      playback.setRunning(true);
      for (let t = 1 / 60; t < end; t += 1 / 60) playback.advance(t);
      playback.advance(end);

      const sought = recorder();
      const direct = createTimelinePlayback(timeline(), sought.effects);
      direct.seek(end);
      direct.setRunning(true);

      expect(played.visible).toEqual(sought.visible);
      expect(played.enabled).toEqual(sought.enabled);
      expect(discrete(played.plays)).toEqual(discrete(sought.plays));
      expect(playback.hiddenComments()).toEqual(direct.hiddenComments());
    }
  });

  test('while paused, everything is applied without playing; ticks only apply changes', () => {
    const rec = recorder();
    const playback = createTimelinePlayback(timeline(), rec.effects, new Map([['note', 8]]));
    playback.seek(2.5);
    expect(rec.plays[SWITCH]).toMatchObject({ active: true, playing: false });
    playback.setRunning(true);
    expect(rec.plays[SWITCH]).toMatchObject({ playing: true });
    const before = rec.calls();
    playback.advance(2.6);
    expect(rec.calls()).toBe(before);
    expect(playback.time()).toBeCloseTo(2.6);
    expect(playback.commentTimes.get('note')).toBe(8);
  });

  test('pausing and playing re-apply only animations and audio, not visibility or enabled flags', () => {
    const calls: string[] = [];
    const playback = createTimelinePlayback(timeline(), {
      setVisible: id => calls.push(`setVisible ${id}`),
      setEnabled: id => calls.push(`setEnabled ${id}`),
      setAnimation: id => calls.push(`setAnimation ${id}`),
      setAudio: id => calls.push(`setAudio ${id}`),
    });
    playback.seek(2.5);
    calls.length = 0;
    playback.setRunning(true);
    playback.setRunning(false);
    expect(calls.filter(c => /^set(Visible|Enabled)/.test(c))).toEqual([]);
    expect(calls.some(c => c.startsWith('setAnimation') || c.startsWith('setAudio'))).toBe(true);
  });

  test('seeking back before a timed interaction resets what it started', () => {
    const rec = recorder();
    const playback = createTimelinePlayback(timeline(), rec.effects);
    playback.seek(2.25);
    expect(rec.plays[SWITCH]).toMatchObject({ active: true });
    expect(rec.plays['click']).toMatchObject({ active: true });
    playback.seek(1);
    expect(rec.plays[SWITCH]).toMatchObject({ active: false, playing: false, position: 0 });
    expect(rec.plays['click']).toMatchObject({ active: false, playing: false, position: 0 });
  });

  test('advance stops at the end of the Scene; seek is limited to it', () => {
    const playback = createTimelinePlayback(timeline(), recorder().effects);
    playback.advance(25);
    expect(playback.time()).toBe(20);
    playback.seek(-3);
    expect(playback.time()).toBe(0);
  });
});

describe('formatClock', () => {
  test('minutes and seconds', () => {
    expect(formatClock(7.9)).toBe('0:07');
    expect(formatClock(62)).toBe('1:02');
  });
});

describe('applyInteraction', () => {
  test('returns a new state and leaves the old one as it was', () => {
    const t = timeline();
    const before = stateAt(t, 0);
    const after = applyInteraction(t, before, 'on', 2);
    expect(before.shown['light']).toBe(false);
    expect(after.shown['light']).toBe(true);
  });
});
