import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeInput } from './__fixtures__/export-input';
import { commentToAnnotation } from './comments';
import { exportManifest } from './exporter';
import type { IIIFSceneExport } from './import.service';
import { parseManifest } from './parser';
import { importedSceneExportInput, withSceneTiming } from './scene-export';
import {
  addDuration,
  defaultDuration,
  removeDuration,
  sameTiming,
  setCommentInterval,
  setCommentTime,
  setDuration,
  setInteractionTime,
  setInterval,
  timingOf,
  timingRows,
  withTiming,
} from './timing-edit';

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
const timing = () => timingOf(example());

describe('timingOf / withTiming', () => {
  test('reads all timing of the example', () => {
    expect(timing()).toEqual({
      duration: 20,
      during: { [HUM]: { start: 4, end: 10 } },
      comments: { [COMMENT]: { time: 8 } },
      interactions: { [ON]: { start: 2, end: 3 }, [OFF]: { start: 12, end: 13 } },
    });
  });

  test('applying the read timing gives the same model', () => {
    const model = example();
    expect(withTiming(model, timingOf(model))).toEqual(model);
  });

  test('applies changed timing to models, audio, comments and interactions', () => {
    const model = example();
    const changed = withTiming(model, {
      duration: 30,
      during: { [SWITCH]: { start: 1, end: 2 } },
      comments: { [COMMENT]: { time: 3, during: { start: 3, end: 6 } } },
      interactions: { [ON]: { start: 5, end: 6 } },
    });
    expect(changed.duration).toBe(30);
    expect(changed.models.find(m => m.annotationId === SWITCH)?.during).toEqual({
      start: 1,
      end: 2,
    });
    expect(changed.audio?.find(a => a.annotationId === HUM)?.during).toBeUndefined();
    expect(changed.comments[0]).toMatchObject({ time: 3, during: { start: 3, end: 6 } });
    expect(changed.interactions?.find(i => i.annotationId === ON)?.at).toEqual({
      start: 5,
      end: 6,
    });
    expect(changed.interactions?.find(i => i.annotationId === OFF)?.at).toBeUndefined();
  });
});

describe('intervals and times', () => {
  test('setInterval limits to the duration, swaps reversed ends and keeps 0.1 s', () => {
    expect(setInterval(timing(), HUM, { start: 12, end: -3 }).timing.during[HUM]).toEqual({
      start: 0,
      end: 12,
    });
    expect(setInterval(timing(), HUM, { start: 5, end: 5.02 }).timing.during[HUM]).toEqual({
      start: 5,
      end: 5.1,
    });
    expect(setInterval(timing(), HUM, { start: 19.98, end: 30 }).timing.during[HUM]).toEqual({
      start: 19.9,
      end: 20,
    });
    expect(setInterval(timing(), HUM, undefined).timing.during[HUM]).toBeUndefined();
  });

  test('comment time and interval', () => {
    expect(setCommentTime(timing(), COMMENT, 25).timing.comments[COMMENT]).toEqual({ time: 20 });
    expect(setCommentTime(timing(), COMMENT, undefined).timing.comments[COMMENT]).toEqual({});
    expect(
      setCommentInterval(timing(), COMMENT, { start: 8, end: 12 }).timing.comments[COMMENT],
    ).toEqual({ time: 8, during: { start: 8, end: 12 } });
    const withInterval = setCommentInterval(timing(), COMMENT, { start: 8, end: 12 }).timing;
    expect(setCommentInterval(withInterval, COMMENT, undefined).timing.comments[COMMENT]).toEqual({
      time: 8,
    });
  });

  test('an interaction keeps the length of its interval when moved', () => {
    expect(setInteractionTime(timing(), OFF, 19.5).timing.interactions[OFF]).toEqual({
      start: 19.5,
      end: 20,
    });
    expect(setInteractionTime(timing(), OFF, -1).timing.interactions[OFF]).toEqual({
      start: 0,
      end: 1,
    });
  });
});

describe('duration', () => {
  test('shortening cuts intervals and moves times to the end, with notices', () => {
    const { timing: short, notices } = setDuration(timing(), 9);
    expect(short.duration).toBe(9);
    expect(short.during[HUM]).toEqual({ start: 4, end: 9 });
    expect(short.interactions[OFF]).toEqual({ start: 9, end: 9 });
    expect(short.comments[COMMENT]).toEqual({ time: 8 });
    expect(notices).toEqual(['1 interval was shortened', '1 time was moved to the end']);
  });

  test('an interval beyond the new duration becomes never present', () => {
    const { timing: short, notices } = setDuration(timing(), 3);
    expect(short.during[HUM]).toEqual({ start: 3, end: 3 });
    expect(short.comments[COMMENT]).toEqual({ time: 3 });
    expect(notices).toEqual(['1 item is now never present', '2 times were moved to the end']);
  });

  test('open ends grow with a longer duration; other intervals stay', () => {
    const open = setInterval(timing(), HUM, { start: 4, end: 20 }).timing;
    expect(setDuration(open, 30).timing.during[HUM]).toEqual({ start: 4, end: 30 });
    expect(setDuration(timing(), 30).timing.during[HUM]).toEqual({ start: 4, end: 10 });
    const never = setDuration(timing(), 3).timing;
    expect(setDuration(never, 30).timing.during[HUM]).toEqual({ start: 3, end: 3 });
  });

  test('a duration below 0.1 s is rejected', () => {
    const before = timing();
    for (const value of [0, -1, Number.NaN, 0.05, Number.POSITIVE_INFINITY]) {
      expect(setDuration(before, value)).toEqual({ timing: before, notices: [] });
    }
  });

  test('addDuration rejects a non-finite duration', () => {
    const untimed = { during: {}, comments: {}, interactions: {} };
    expect(addDuration(untimed, Number.POSITIVE_INFINITY)).toEqual({ timing: untimed, notices: [] });
  });

  test('removing the duration removes all times; adding gives an empty timeline', () => {
    const { timing: removed, notices } = removeDuration(timing());
    expect(removed).toEqual({ during: {}, comments: {}, interactions: {} });
    expect(notices).toEqual(['2 timed interactions no longer run without a timeline']);
    const model = withTiming(example(), removed);
    expect(model.duration).toBeUndefined();
    expect(model.audio?.find(a => a.annotationId === HUM)?.during).toBeUndefined();
    expect(model.comments[0].time).toBeUndefined();
    expect(model.interactions?.every(i => !i.at)).toBe(true);
    expect(addDuration(removed, 15).timing).toEqual({
      duration: 15,
      during: {},
      comments: {},
      interactions: {},
    });
    expect(addDuration(timing(), 15).timing.duration).toBe(20);
  });

  test('default duration: 10 s or the longest declared audio', () => {
    const model = example();
    expect(defaultDuration(model)).toBe(10);
    const long = {
      ...model,
      audio: model.audio?.map(a => ({ ...a, source: { ...a.source, duration: 25 } })),
    };
    expect(defaultDuration(long)).toBe(25);
  });
});

describe('timingRows', () => {
  test('one row per model, light, audio, comment and timed interaction', () => {
    const rows = timingRows(example());
    expect(rows.map(r => r.kind)).toEqual([
      'model',
      'light',
      'light',
      'audio',
      'audio',
      'comment',
      'interaction',
      'interaction',
    ]);
    expect(rows[0]).toEqual({ id: SWITCH, kind: 'model', label: 'light_switch.glb' });
    expect(rows.find(r => r.id === HUM)?.label).toBe('hum');
    expect(rows.find(r => r.id === COMMENT)?.locked).toBeUndefined();
  });

  test('a comment anchored on another annotation is locked', () => {
    const model = example();
    const anchored = {
      ...model,
      comments: model.comments.map(c => ({ ...c, anchorAnnotationId: SWITCH })),
    };
    expect(timingRows(anchored).find(r => r.id === COMMENT)?.locked).toBe(
      'Anchored on another annotation: its time cannot be exported',
    );
  });
});

describe('edited timing round trip', () => {
  test('edit, export and parse give the edited timing', () => {
    const original = example();
    const scene: IIIFSceneExport = {
      duration: original.duration,
      models: original.models.map(m => ({ url: m.url, meshes: [], annotationId: m.annotationId })),
      canvases: [],
      comments: original.comments,
      interactions: original.interactions ?? [],
      labels: {},
      name: original.label,
      describeCameraAlternatives: () => [],
      describeLights: () => [],
      describeAudio: () => [],
      activateComment: () => {},
    };
    let edit = setDuration(timingOf(original), 30).timing;
    edit = setInterval(edit, SWITCH, { start: 1, end: 25 }).timing;
    edit = setCommentInterval(edit, COMMENT, { start: 8, end: 14 }).timing;
    edit = setInteractionTime(edit, OFF, 22).timing;
    const edited = withTiming(original, edit);
    const updated = withSceneTiming(scene, edited);
    const { input } = importedSceneExportInput(
      {
        ...updated,
        describeAudio: () =>
          (edited.audio ?? []).map(a => ({
            kind: a.kind,
            sourceId: a.annotationId,
            source: a.source,
            ...(a.position ? { position: a.position } : {}),
            ...(a.during ? { during: a.during } : {}),
          })),
      },
      original.label,
      { toAbsolute: url => url, placementOf: () => ({ warnings: [] }) },
    );
    const annotations = edited.comments.map((comment, index) =>
      commentToAnnotation(
        comment,
        index + 1,
        { position: { x: 0, y: 0, z: 1 }, target: comment.point } as any,
        { x: 0, y: 0, z: 1 },
      ),
    );
    const { manifest } = exportManifest(
      makeInput({ modelUrl: undefined, modelTransform: undefined, annotations, ...input }),
    );
    const reparsed = parseManifest(JSON.parse(JSON.stringify(manifest)));
    expect(reparsed.duration).toBe(30);
    expect(reparsed.models[0].during).toEqual({ start: 1, end: 25 });
    expect(reparsed.audio?.find(a => a.source.id.endsWith('hum.wav'))?.during).toEqual({
      start: 4,
      end: 10,
    });
    expect(reparsed.comments[0]).toMatchObject({ time: 8, during: { start: 8, end: 14 } });
    expect(reparsed.interactions?.map(i => i.at).filter(Boolean)).toEqual([
      { start: 2, end: 3 },
      { start: 22, end: 23 },
    ]);
  });
});

describe('sameTiming', () => {
  test('ignores key order', () => {
    const t = timing();
    const reordered = {
      interactions: { [OFF]: { end: 13, start: 12 }, [ON]: { start: 2, end: 3 } },
      comments: { [COMMENT]: { time: 8 } },
      during: { [HUM]: { end: 10, start: 4 } },
      duration: 20,
    };
    expect(sameTiming(t, reordered)).toBe(true);
  });

  test('detects changes', () => {
    const t = timing();
    expect(sameTiming(t, setInterval(t, HUM, { start: 5, end: 10 }).timing)).toBe(false);
    expect(sameTiming(t, setCommentTime(t, COMMENT, 9).timing)).toBe(false);
    expect(sameTiming(t, setDuration(t, 30).timing)).toBe(false);
    expect(sameTiming(t, removeDuration(t).timing)).toBe(false);
  });
});
