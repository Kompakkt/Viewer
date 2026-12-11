import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInteractionRunner } from './interactions';
import type { IIIFInteraction } from './model';
import { parseManifest } from './parser';

const LIGHTSWITCH_DIR = join(import.meta.dir, '../../assets/iiif-external-examples/lightswitch');
const readLightswitch = (file: string) =>
  parseManifest(JSON.parse(readFileSync(join(LIGHTSWITCH_DIR, file), 'utf8')));

/** A runner whose effects are recorded as strings. */
const recording = (interactions: IIIFInteraction[]) => {
  const log: string[] = [];
  const runner = createInteractionRunner(interactions, {
    setVisible: (id, visible) => log.push(`${visible ? 'show' : 'hide'} ${id}`),
    startAnimation: (id, name, speed) => log.push(`start ${id} ${name} ${speed}`),
    stopAnimation: (id, name) => log.push(`stop ${id} ${name}`),
    resetAnimation: (id, name) => log.push(`reset ${id} ${name}`),
  });
  return { log, runner };
};

describe('createInteractionRunner', () => {
  const on: IIIFInteraction = {
    annotationId: 'on',
    targets: ['switch'],
    disabled: false,
    steps: [
      { annotationId: 'on', actions: ['disable'] },
      { annotationId: 'off', actions: ['enable'] },
      { annotationId: 'lamp', actions: ['show'] },
      { annotationId: 'switch', actions: ['start'], animation: { name: 'Flip', speed: 1 } },
    ],
  };
  const off: IIIFInteraction = {
    annotationId: 'off',
    targets: ['switch'],
    disabled: true,
    steps: [
      { annotationId: 'off', actions: ['disable'] },
      { annotationId: 'lamp', actions: ['hide'] },
      { annotationId: 'switch', actions: ['start'], animation: { name: 'Flip', speed: -1 } },
      { annotationId: 'on', actions: ['enable'] },
    ],
  };

  test('toggles between two interactions that enable each other', () => {
    const { log, runner } = recording([on, off]);
    expect(runner.trigger('switch')).toBe(1);
    expect(log).toEqual(['show lamp', 'start switch Flip 1']);
    expect(runner.isEnabled('on')).toBe(false);
    expect(runner.isEnabled('off')).toBe(true);

    log.length = 0;
    expect(runner.trigger('switch')).toBe(1);
    expect(log).toEqual(['hide lamp', 'start switch Flip -1']);
    expect(runner.isEnabled('on')).toBe(true);

    log.length = 0;
    runner.trigger('switch');
    expect(log).toEqual(['show lamp', 'start switch Flip 1']);
  });

  test('an interaction enabled during a trigger does not run in the same trigger', () => {
    const { log, runner } = recording([off, on]);
    runner.trigger('switch');
    expect(log).toEqual(['show lamp', 'start switch Flip 1']);
  });

  test('ignores other targets and lists the triggers', () => {
    const { log, runner } = recording([on, off]);
    expect(runner.trigger('lamp')).toBe(0);
    expect(log).toEqual([]);
    expect([...runner.triggers]).toEqual(['switch']);
  });

  test('stop and reset act on the selected animation; speed defaults to 1', () => {
    const { log, runner } = recording([
      {
        annotationId: 'a',
        targets: ['t'],
        disabled: false,
        steps: [
          { annotationId: 'm', actions: ['stop', 'reset', 'start'], animation: { name: 'Run' } },
        ],
      },
    ]);
    runner.trigger('t');
    expect(log).toEqual(['stop m Run', 'reset m Run', 'start m Run 1']);
  });
});

describe('light switch examples', () => {
  const MODEL = 'https://example.org/iiif/painting-annotation/lightswitch-1';
  const LIGHT = 'https://example.org/iiif/scene/switch/scene-1/lights/point-light-4';
  const COMMENT = 'https://example.org/iiif/scene/switch/scene-1/annos/1/switch-comment-0';

  test('lightswitch.json: clicking the model toggles the hidden light', () => {
    const model = readLightswitch('lightswitch.json');
    expect(model.warnings).toEqual([]);
    expect(model.lights.find(l => l.annotationId === LIGHT)?.hidden).toBe(true);
    // The comment targets the model: anchored on it when the scene is built
    expect(model.comments.map(c => [c.annotationId, c.anchorAnnotationId])).toEqual([
      [COMMENT, MODEL],
    ]);
    expect(model.interactions?.map(i => [i.targets, i.disabled])).toEqual([
      [[MODEL], false],
      [[MODEL], true],
    ]);
    const { log, runner } = recording(model.interactions!);
    runner.trigger(MODEL);
    runner.trigger(MODEL);
    runner.trigger(COMMENT);
    expect(log).toEqual([`show ${LIGHT}`, `hide ${LIGHT}`]);
  });

  test('lightswitch-animated.json: the switch animation plays forwards and backwards', () => {
    const model = readLightswitch('lightswitch-animated.json');
    expect(model.warnings).toEqual([]);
    const { log, runner } = recording(model.interactions!);
    runner.trigger(MODEL);
    runner.trigger(MODEL);
    expect(log).toEqual([
      `show ${LIGHT}`,
      `start ${MODEL} SwitchAction 1`,
      `hide ${LIGHT}`,
      `start ${MODEL} SwitchAction -1`,
    ]);
  });

  test('lightswitch-animated-anno.json: the comment is the switch', () => {
    const model = readLightswitch('lightswitch-animated-anno.json');
    expect(model.warnings).toEqual([]);
    const { log, runner } = recording(model.interactions!);
    expect(runner.trigger(MODEL)).toBe(0);
    runner.trigger(COMMENT);
    expect(log).toEqual([`show ${LIGHT}`, `start ${MODEL} SwitchAction 1`]);
  });

  test('Voyager exports: the model is the switch, the comment is a List of a Choice', () => {
    const model = readLightswitch('voyager_iiif_lightswitch_anim.json');
    expect(model.warnings).toEqual([
      'Annotation https://example.org/iiif/3d/anno1: Unsupported body type "imagebasedlight"',
    ]);
    expect(model.comments[0].title).toBe('Click the switch to turn the light on or off');
    const { log, runner } = recording(model.interactions!);
    runner.trigger('https://example.org/iiif/3d/anno4');
    expect(log).toEqual([
      'show https://example.org/iiif/3d/anno2',
      'start https://example.org/iiif/3d/anno4 SwitchAction 1',
    ]);
  });
});
