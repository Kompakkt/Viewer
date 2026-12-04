import { describe, expect, test } from 'bun:test';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { commentToAnnotation, perspectiveFromCamera } from './comments';
import { composeIIIFTransforms, effectiveModelTransform, nodeMatrix } from './placement';
import { makeInput, makeSettings } from './__fixtures__/export-input';
import { exportManifest } from './exporter';
import { parseManifest } from './parser';

const closeTo = (
  actual: { x: number; y: number; z: number },
  expected: { x: number; y: number; z: number },
) => {
  expect(actual.x).toBeCloseTo(expected.x);
  expect(actual.y).toBeCloseTo(expected.y);
  expect(actual.z).toBeCloseTo(expected.z);
};

/** Placement as the scene builder applies it: the transforms, then the target's PointSelector. */
const placementOf = (m: {
  transforms: IIIFTransform[];
  position?: { x: number; y: number; z: number };
}) =>
  composeIIIFTransforms([
    ...m.transforms,
    ...(m.position ? [{ kind: 'translate' as const, value: m.position }] : []),
  ]);

describe('round trip: exportManifest → parseManifest', () => {
  // A model displayed by Kompakkt: glTF __root__ (loader matrix L) below an auto-placed center node.
  const loaderLocal = Matrix.Compose(
    new Vector3(1, 1, -1),
    new Quaternion(0, 1, 0, 0),
    Vector3.Zero(),
  );
  const center = Matrix.Translation(-1, -2, -3)
    .multiply(
      Matrix.Compose(
        new Vector3(2, 2, 2),
        Quaternion.FromEulerAngles(0.3, -1.1, 0.7),
        Vector3.Zero(),
      ),
    )
    .multiply(Matrix.Translation(4, 0.5, -2));
  const world = loaderLocal.multiply(center);
  const { transform: modelTransform } = effectiveModelTransform(world, loaderLocal);

  const settings = makeSettings({
    scale: { x: 2, y: 2, z: 2 },
    rotation: { x: 10, y: 45, z: -30 },
    translate: { x: 1, y: 2, z: 3 },
  });
  const input = makeInput({ settings, modelTransform });
  const model = parseManifest(JSON.parse(JSON.stringify(exportManifest(input).manifest)));

  test('model, placement and background survive', () => {
    expect(model.label).toBe('Pawn');
    expect(model.models[0].url).toBe(input.modelUrl!);
    expect(model.backgroundColor).toEqual({ r: 153, g: 204, b: 255 });
    const reimported = loaderLocal.multiply(nodeMatrix(placementOf(model.models[0])));
    for (const p of [new Vector3(0, 0, 0), new Vector3(1, 2, 3), new Vector3(-5, 0.5, 2)]) {
      closeTo(Vector3.TransformCoordinates(p, reimported), Vector3.TransformCoordinates(p, world));
    }
  });

  test('initial camera survives', () => {
    const camera = model.cameras.find(c => !c.hidden)!;
    const perspective = perspectiveFromCamera(camera, { x: 0, y: 0, z: 0 })!;
    closeTo(perspective.position as any, settings.cameraPositionInitial.position);
    closeTo(perspective.target as any, settings.cameraPositionInitial.target);
  });

  test('comments survive with order, text, point and perspective', () => {
    const sorted = [...input.annotations].sort((a, b) => a.ranking - b.ranking);
    expect(model.comments).toHaveLength(sorted.length);

    model.comments.forEach((comment, index) => {
      const original = sorted[index];
      const camera = model.cameras.find(c => c.annotationId === comment.cameraAnnotationId)!;
      expect(camera.hidden).toBe(true);
      const perspective = perspectiveFromCamera(camera, comment.point)!;
      const annotation = commentToAnnotation(comment, index + 1, perspective, { x: 0, y: 1, z: 0 });

      expect(annotation.ranking).toBe(original.ranking);
      expect(annotation.body.content.title).toBe(original.body.content.title);
      expect(annotation.body.content.description).toBe(original.body.content.description);
      closeTo(
        annotation.target.selector.referencePoint as any,
        original.target.selector.referencePoint as any,
      );
      closeTo(
        perspective.position as any,
        original.body.content.relatedPerspective.position as any,
      );
      closeTo(perspective.target as any, original.body.content.relatedPerspective.target as any);
    });
  });
});

describe('round trip: several models', () => {
  test('every model keeps its url and placement', () => {
    const transforms = [
      {
        scale: { x: 1, y: 1, z: 1 },
        rotation: { x: 0, y: 0, z: 0 },
        translation: { x: 0, y: 0.03, z: 0.05 },
      },
      {
        scale: { x: 2, y: 2, z: 2 },
        rotation: { x: 10, y: 20, z: 30 },
        translation: { x: 0, y: 0.18, z: 0 },
      },
    ];
    const input = makeInput({
      modelUrl: undefined,
      modelTransform: undefined,
      models: [
        { url: 'https://example.org/a.glb', transform: transforms[0] },
        { url: 'https://example.org/b.glb', transform: transforms[1] },
      ],
    });
    const model = parseManifest(JSON.parse(JSON.stringify(exportManifest(input).manifest)));
    expect(model.models.map(m => m.url)).toEqual([
      'https://example.org/a.glb',
      'https://example.org/b.glb',
    ]);
    model.models.forEach((m, i) => {
      const composed = placementOf(m);
      const expected = composeIIIFTransforms([
        ...(i === 1 ? [{ kind: 'scale' as const, value: transforms[1].scale }] : []),
        ...(i === 1 ? [{ kind: 'rotate' as const, value: transforms[1].rotation }] : []),
        { kind: 'translate', value: transforms[i].translation },
      ]);
      for (const p of [new Vector3(0, 0, 0), new Vector3(1, 2, 3)]) {
        closeTo(
          Vector3.TransformCoordinates(p, nodeMatrix(composed)),
          Vector3.TransformCoordinates(p, nodeMatrix(expected)),
        );
      }
    });
  });
});

describe('round trip: Canvases and an OrthographicCamera', () => {
  const canvas = {
    id: 'https://example.org/canvas/1',
    type: 'Canvas',
    width: 400,
    height: 300,
    items: [],
  };
  const transforms = [
    { kind: 'scale' as const, value: { x: 0.01, y: 0.01, z: 1 } },
    { kind: 'rotate' as const, value: { x: 0, y: 45, z: 0 } },
  ];
  const position = { x: -2, y: 3, z: 0.5 };
  const original = parseManifest({
    id: 'https://example.org/m',
    type: 'Manifest',
    label: { none: ['m'] },
    items: [
      {
        id: 'https://example.org/scene',
        type: 'Scene',
        items: [
          {
            id: 'https://example.org/page',
            type: 'AnnotationPage',
            items: [
              {
                id: 'https://example.org/anno/canvas',
                type: 'Annotation',
                motivation: ['painting'],
                body: {
                  type: 'SpecificResource',
                  source: { id: canvas.id, type: 'Canvas' },
                  transform: [
                    { type: 'ScaleTransform', x: 0.01, y: 0.01, z: 1 },
                    { type: 'RotateTransform', x: 0, y: 45, z: 0 },
                  ],
                },
                target: {
                  type: 'SpecificResource',
                  source: { id: 'https://example.org/scene', type: 'Scene' },
                  selector: [{ type: 'PointSelector', ...position }],
                },
              },
            ],
          },
        ],
      },
      canvas,
    ],
  });
  const input = makeInput({
    modelUrl: undefined,
    modelTransform: undefined,
    models: [],
    canvases: original.canvases,
    camera: {
      projection: 'orthographic',
      position: { x: 0, y: 1, z: 5 },
      target: { x: 0, y: 1, z: 0 },
      viewHeight: 2.5,
    },
  });
  const model = parseManifest(JSON.parse(JSON.stringify(exportManifest(input).manifest)));

  test('the parsed Canvas keeps its transforms and position', () => {
    expect(original.canvases[0].transforms).toEqual(transforms);
    expect(original.canvases[0].position).toEqual(position);
  });

  test('the Canvas keeps its corners', () => {
    expect(model.canvases).toHaveLength(1);
    expect(model.canvases[0].canvas).toEqual(canvas);
    model.canvases[0].corners!.forEach((corner, i) =>
      closeTo(corner, original.canvases[0].corners![i]),
    );
  });

  test('the OrthographicCamera keeps projection, view height and placement', () => {
    const camera = model.cameras.find(c => !c.hidden)!;
    expect(camera.projection).toBe('orthographic');
    expect(camera.viewHeight).toBe(2.5);
    expect(camera.position).toEqual({ x: 0, y: 1, z: 5 });
    expect(camera.lookAtPoint).toEqual({ x: 0, y: 1, z: 0 });
  });
});

describe('round trip: languages', () => {
  test('a multilingual comment and the labels survive import → export → import', () => {
    const SCENE_ID = 'https://example.org/scene';
    const original = {
      id: 'https://example.org/manifest',
      type: 'Manifest',
      label: { en: ['Astronaut'], es: ['Astronauta'] },
      items: [
        {
          id: SCENE_ID,
          type: 'Scene',
          annotations: [
            {
              id: 'https://example.org/comments',
              type: 'AnnotationPage',
              items: [
                {
                  id: 'https://example.org/comment/glove',
                  type: 'Annotation',
                  motivation: ['commenting'],
                  body: {
                    type: 'Choice',
                    items: [
                      { type: 'TextualBody', value: 'Glove', language: ['en'] },
                      { type: 'TextualBody', value: 'Guante', language: ['es'] },
                    ],
                  },
                  target: {
                    type: 'SpecificResource',
                    source: { id: SCENE_ID, type: 'Scene' },
                    selector: [{ type: 'PointSelector', x: 1, y: 2, z: 3 }],
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    const imported = parseManifest(original, { languages: ['es'] });
    const comment = imported.comments[0];
    const annotation = commentToAnnotation(
      comment,
      1,
      { position: { x: 0, y: 0, z: 5 }, target: comment.point } as any,
      { x: 0, y: 1, z: 0 },
    );
    const exported = exportManifest(
      makeInput({
        entityName: imported.label,
        annotations: [annotation],
        labels: { manifest: imported.labelMap, scene: imported.sceneLabelMap },
        commentSources: {
          [comment.annotationId]: {
            title: comment.title,
            description: comment.description,
            bodies: comment.bodies!,
          },
        },
      }),
    ).manifest;
    const reimported = parseManifest(JSON.parse(JSON.stringify(exported)), { languages: ['en'] });
    expect(reimported.labelMap).toEqual(original.label);
    expect(reimported.label).toBe('Astronaut');
    expect(reimported.comments[0].title).toBe('Glove');
    expect(reimported.comments[0].bodies).toEqual(comment.bodies);
  });
});

describe('round trip: light directions', () => {
  test('Directional and Spot lights keep their direction and cone', () => {
    const rotation = { x: 30, y: -50, z: 10 };
    const settings = makeSettings({
      lights: [
        { type: 'Directional', position: { x: 1, y: 4, z: -2 }, rotation, intensity: 0.8 },
        {
          type: 'Spot',
          position: { x: 0, y: 3, z: 1 },
          rotation,
          intensity: 0.5,
          angle: Math.PI / 3,
        },
      ] as any,
    });
    const model = parseManifest(
      JSON.parse(JSON.stringify(exportManifest(makeInput({ settings })).manifest)),
    );
    // What Kompakkt displays: the proxy's +z axis rotated by the Euler angles (Babylon space).
    const expected = new Vector3(0, 0, 1).applyRotationQuaternion(
      Quaternion.FromEulerAngles((30 * Math.PI) / 180, (-50 * Math.PI) / 180, (10 * Math.PI) / 180),
    );
    for (const light of model.lights) {
      const position = new Vector3(-light.position!.x, light.position!.y, light.position!.z);
      const lookAt = new Vector3(-light.lookAtPoint!.x, light.lookAtPoint!.y, light.lookAtPoint!.z);
      closeTo(lookAt.subtract(position).normalize(), expected);
    }
    expect(model.lights.map(l => l.kind)).toEqual(['directional', 'spot']);
    // Babylon's full cone angle of 60° is a half angle of 30° in IIIF.
    expect(model.lights[1].angle).toBeCloseTo(30);
  });
});

describe('round trip: lights of an imported scene', () => {
  test('kind, colour, intensity, angle, lookAt and transforms survive', () => {
    const lights = [
      {
        kind: 'ambient' as const,
        label: { en: ['Green'] },
        color: { r: 0, g: 255, b: 0 },
        intensity: 0.5,
      },
      {
        kind: 'spot' as const,
        position: { x: 0, y: 3, z: 1 },
        lookAt: { x: 0, y: 0, z: 0 },
        angle: 20,
        intensity: 0.8,
      },
      {
        kind: 'directional' as const,
        transforms: [{ kind: 'rotate' as const, value: { x: -45, y: 0, z: 0 } }],
      },
    ];
    const model = parseManifest(
      JSON.parse(JSON.stringify(exportManifest(makeInput({ lights })).manifest)),
    );
    expect(model.lights.map(l => l.kind)).toEqual(['ambient', 'spot', 'directional']);
    expect(model.lights[0].labelMap).toEqual({ en: ['Green'] });
    expect(model.lights[0].color).toEqual({ r: 0, g: 255, b: 0 });
    expect(model.lights[0].intensity).toBe(0.5);
    expect(model.lights[1].position).toEqual({ x: 0, y: 3, z: 1 });
    expect(model.lights[1].lookAtPoint).toEqual({ x: 0, y: 0, z: 0 });
    expect(model.lights[1].angle).toBe(20);
    expect(model.lights[2].transforms).toEqual(lights[2].transforms);
  });
});

describe('round trip: Choice of cameras', () => {
  test('both cameras come back as one switchable choice group', () => {
    const camera = {
      projection: 'orthographic' as const,
      position: { x: 0, y: 3, z: -10 },
      target: { x: 2, y: 1, z: 0 },
      viewHeight: 6.5,
      label: 'Ortho',
    };
    const alternative = {
      ...camera,
      projection: 'perspective' as const,
      viewHeight: undefined,
      fieldOfView: 50,
      label: 'Persp',
    };
    const model = parseManifest(
      JSON.parse(
        JSON.stringify(
          exportManifest(makeInput({ camera, cameraAlternatives: [alternative] })).manifest,
        ),
      ),
    );
    const group = model.cameras.filter(c => c.choiceGroup);
    expect(group.map(c => [c.projection, c.label, c.hidden])).toEqual([
      ['orthographic', 'Ortho', false],
      ['perspective', 'Persp', true],
    ]);
    expect(group[0].viewHeight).toBe(6.5);
    expect(group[1].fieldOfView).toBe(50);
    expect(group.every(c => c.position?.z === -10 && c.lookAtPoint?.x === 2)).toBe(true);
  });
});

describe('round trip: activating annotations', () => {
  test('without scope, the activating annotations alone link each comment to its camera', () => {
    const input = makeInput();
    const manifest = JSON.parse(JSON.stringify(exportManifest(input).manifest));
    for (const comment of manifest.items[0].annotations[0].items) delete comment.scope;
    const model = parseManifest(manifest);
    expect(model.comments).toHaveLength(2);
    model.comments.forEach(comment => {
      const camera = model.cameras.find(c => c.annotationId === comment.cameraAnnotationId);
      expect(camera?.hidden).toBe(true);
      expect(comment.cameraAnnotationId).toContain('/comment-camera/');
    });
    expect(model.warnings.filter(w => w.includes('ctivating'))).toEqual([]);
  });
});

describe('round trip: activating show/hide steps', () => {
  test('hidden state and steps survive import → export → import', () => {
    const S = 'https://example.org/scene';
    const scene = { id: S, type: 'Scene' };
    const original = parseManifest({
      id: 'https://example.org/m',
      type: 'Manifest',
      label: { none: ['m'] },
      items: [
        {
          ...scene,
          items: [
            {
              id: 'https://example.org/p',
              type: 'AnnotationPage',
              items: [
                {
                  id: 'https://example.org/anno/mandible',
                  type: 'Annotation',
                  motivation: ['painting'],
                  body: { id: 'https://example.org/mandible.glb', type: 'Model' },
                  target: scene,
                },
                {
                  id: 'https://example.org/anno/spot',
                  type: 'Annotation',
                  motivation: ['painting'],
                  behavior: ['hidden'],
                  body: { type: 'SpotLight', angle: 20 },
                  target: {
                    type: 'SpecificResource',
                    source: scene,
                    selector: [{ type: 'PointSelector', x: 0, y: 1, z: 0 }],
                  },
                },
              ],
            },
          ],
          annotations: [
            {
              id: 'https://example.org/c',
              type: 'AnnotationPage',
              items: [
                {
                  id: 'https://example.org/comment/tooth',
                  type: 'Annotation',
                  motivation: ['commenting'],
                  body: { type: 'TextualBody', value: 'Tooth' },
                  target: {
                    type: 'SpecificResource',
                    source: scene,
                    selector: [{ type: 'PointSelector', x: 0, y: 0, z: 0 }],
                  },
                },
                {
                  id: 'https://example.org/act',
                  type: 'Annotation',
                  motivation: ['activating'],
                  target: { id: 'https://example.org/comment/tooth', type: 'Annotation' },
                  body: [
                    {
                      type: 'SpecificResource',
                      source: { id: 'https://example.org/anno/mandible', type: 'Annotation' },
                      action: ['hide'],
                    },
                    {
                      type: 'SpecificResource',
                      source: { id: 'https://example.org/anno/spot', type: 'Annotation' },
                      action: ['show'],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const comment = original.comments[0];
    const annotation = commentToAnnotation(
      comment,
      1,
      { position: { x: 0, y: 0, z: 5 }, target: comment.point } as any,
      { x: 0, y: 1, z: 0 },
    );
    const exported = exportManifest(
      makeInput({
        modelUrl: undefined,
        modelTransform: undefined,
        models: original.models.map(m => ({
          url: m.url,
          sourceId: m.annotationId,
          hidden: m.hidden,
        })),
        lights: original.lights.map(l => ({
          kind: l.kind,
          sourceId: l.annotationId,
          hidden: l.hidden,
          position: l.position,
          angle: l.angle,
        })),
        annotations: [annotation],
        commentActivations: {
          [comment.annotationId]: comment.activationSteps!.map(s => ({
            sourceId: s.annotationId,
            actions: s.actions,
          })),
        },
      }),
    ).manifest;
    const reimported = parseManifest(JSON.parse(JSON.stringify(exported)));
    expect(reimported.models[0].hidden).toBeUndefined();
    expect(reimported.lights[0].hidden).toBe(true);
    const steps = reimported.comments[0].activationSteps!;
    expect(
      steps.map(s => [
        reimported.models.some(m => m.annotationId === s.annotationId) ? 'model' : 'light',
        s.actions,
      ]),
    ).toEqual([
      ['model', ['hide']],
      ['light', ['show']],
    ]);
    expect(reimported.warnings).toEqual([]);
  });
});

describe('round trip: descriptive properties of an imported manifest', () => {
  test('summary, metadata, requiredStatement, rights and provider survive', () => {
    const descriptive = {
      summary: { en: ['A whale'] },
      metadata: [{ label: { en: ['Species'] }, value: { en: ['Minke whale'] } }],
      requiredStatement: { label: { en: ['Attribution'] }, value: { en: ['Example'] } },
      rights: 'http://creativecommons.org/licenses/by/4.0/',
      provider: [{ id: 'https://example.org/agent', type: 'Agent', label: { en: ['Example'] } }],
    };
    const original = parseManifest({
      id: 'https://example.org/m',
      type: 'Manifest',
      label: { en: ['Whale'] },
      ...descriptive,
      items: [{ id: 'https://example.org/scene', type: 'Scene', items: [] }],
    });
    expect(original.descriptive).toEqual(descriptive);
    const exported = exportManifest(makeInput({ descriptive: original.descriptive })).manifest;
    expect(parseManifest(JSON.parse(JSON.stringify(exported))).descriptive).toEqual(descriptive);
  });
});
