import { describe, expect, test } from 'bun:test';
import { makeAnnotation, makeInput, makeSettings } from './__fixtures__/export-input';
import { exportManifest, isPublicUrl, modelFormatFromUrl } from './exporter';

const BASE = 'https://viewer.example/viewer/iiif/e1';
const SCENE = `${BASE}/scene/1`;

const ID_TYPES = [
  'Manifest',
  'Scene',
  'Canvas',
  'AnnotationPage',
  'Annotation',
  'PerspectiveCamera',
  'OrthographicCamera',
];
const REFERENCE_KEYS = ['scope', 'target', 'source'];

const collectIds = (value: unknown, ids: string[] = []): string[] => {
  if (Array.isArray(value)) value.forEach(v => collectIds(v, ids));
  else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record['id'] === 'string' && ID_TYPES.includes(record['type'] as string))
      ids.push(record['id']);
    for (const [key, v] of Object.entries(record)) {
      if (!REFERENCE_KEYS.includes(key)) collectIds(v, ids);
    }
  }
  return ids;
};

const sceneOf = (input: ReturnType<typeof makeInput>) => {
  const result = exportManifest(input);
  return { ...result, scene: result.manifest.items[0] as any };
};
const commentsOf = (scene: any): any[] =>
  (scene.annotations?.[0]?.items ?? []).filter((a: any) => a.motivation?.includes('commenting'));
const activationsOf = (scene: any): any[] =>
  (scene.annotations?.[0]?.items ?? []).filter((a: any) => a.motivation?.includes('activating'));

describe('helpers', () => {
  test('modelFormatFromUrl', () => {
    expect(modelFormatFromUrl('https://x/y/model.GLB?token=1')).toBe('model/gltf-binary');
    expect(modelFormatFromUrl('https://x/y/model.gltf')).toBe('model/gltf+json');
    expect(modelFormatFromUrl('https://x/y/model.xyz')).toBeUndefined();
  });

  test('isPublicUrl', () => {
    expect(isPublicUrl('https://kompakkt.de/a.glb')).toBe(true);
    expect(isPublicUrl('blob:https://x/123')).toBe(false);
    expect(isPublicUrl('http://localhost:4200/a.glb')).toBe(false);
    expect(isPublicUrl('not a url')).toBe(false);
  });
});

describe('exportManifest', () => {
  test('builds a IIIF 4.0 manifest with one scene', () => {
    const { manifest, warnings } = exportManifest(makeInput());
    expect(manifest['@context']).toBe('http://iiif.io/api/presentation/4/context.json');
    expect(manifest.type).toBe('Manifest');
    expect(manifest.id).toBe('https://viewer.example/viewer/?entity=e1');
    expect(manifest.label).toEqual({ none: ['Pawn'] });
    const scene = manifest.items[0] as any;
    expect(scene.type).toBe('Scene');
    expect(scene.id).toBe(SCENE);
    expect(scene.backgroundColor).toBe('#99CCFF');
    expect(warnings).toEqual([]);
  });

  test('paints the model without transforms when settings are neutral', () => {
    const scene = exportManifest(makeInput()).manifest.items[0] as any;
    const model = scene.items[0].items[0];
    expect(model.motivation).toEqual(['painting']);
    expect(model.body).toEqual({
      id: 'https://kompakkt.de/server/models/pawn/high.glb',
      type: 'Model',
      format: 'model/gltf-binary',
    });
    expect(model.target).toEqual({ id: SCENE, type: 'Scene' });
  });

  test('exports the effective model placement (IIIF space) and ignores settings transforms', () => {
    const settings = makeSettings({
      scale: { x: 5, y: 5, z: 5 },
      rotation: { x: 1, y: 2, z: 3 },
      translate: { x: 9, y: 9, z: 9 },
    });
    const modelTransform = {
      scale: { x: 2, y: 3, z: 4 },
      rotation: { x: 10, y: -20, z: 30 },
      translation: { x: -1, y: 2, z: 3 },
    };
    const { manifest, warnings } = exportManifest(makeInput({ settings, modelTransform }));
    const scene = manifest.items[0] as any;
    expect(scene.items[0].items[0].body.transform).toEqual([
      { type: 'ScaleTransform', x: 2, y: 3, z: 4 },
      { type: 'RotateTransform', x: 10, y: -20, z: 30 },
    ]);
    // The final translation is the target's PointSelector.
    expect(scene.items[0].items[0].target.selector).toEqual([
      { type: 'PointSelector', x: -1, y: 2, z: 3 },
    ]);
    expect(warnings).toEqual([]);
  });

  test('falls back to settings transforms with a warning when no effective placement is given', () => {
    const settings = makeSettings({
      scale: { x: 2, y: 2, z: 2 },
      rotation: { x: 10, y: 90, z: 0 },
      translate: { x: 1, y: 2, z: 3 },
    });
    const { manifest, warnings } = exportManifest(
      makeInput({ settings, modelTransform: undefined }),
    );
    const scene = manifest.items[0] as any;
    expect(scene.items[0].items[0].body.transform).toEqual([
      { type: 'ScaleTransform', x: 2, y: 2, z: 2 },
      { type: 'RotateTransform', x: 10, y: -90, z: 0 },
    ]);
    expect(scene.items[0].items[0].target.selector).toEqual([
      { type: 'PointSelector', x: -1, y: 2, z: 3 },
    ]);
    expect(warnings.some(w => w.includes('placement'))).toBe(true);
  });

  test('exports the initial camera as cartesian PerspectiveCamera with id', () => {
    const scene = exportManifest(makeInput()).manifest.items[0] as any;
    const camera = scene.items[0].items.find((a: any) => a.id.endsWith('/anno/camera'));
    expect(camera.id).toBe(`${SCENE}/anno/camera`);
    expect(camera.body.id).toBe(`${BASE}/camera/initial`);
    expect(camera.body.type).toBe('PerspectiveCamera');
    expect(camera.body.lookAt).toEqual({ type: 'PointSelector', x: 0, y: 0, z: 0 });
    const selector = camera.target.selector[0];
    expect(selector.x).toBeCloseTo(0);
    expect(selector.y).toBeCloseTo(0);
    expect(selector.z).toBeCloseTo(10);
  });

  test('exports comments sorted by ranking with point and hidden camera', () => {
    const scene = exportManifest(makeInput()).manifest.items[0] as any;
    const comments = commentsOf(scene);
    expect(comments.map((c: any) => c.id)).toEqual([`${SCENE}/comment/a1`, `${SCENE}/comment/a2`]);
    expect(comments[0].motivation).toEqual(['commenting']);
    expect(comments[0].body).toEqual({
      type: 'TextualBody',
      value: 'First',
      format: 'text/markdown',
      label: { none: ['First'] },
    });
    expect(comments[0].target.selector).toEqual([{ type: 'PointSelector', x: 1, y: 2, z: 3 }]);
    expect(comments[0].scope).toEqual([{ id: `${SCENE}/comment-camera/a1`, type: 'Annotation' }]);
    const camera = scene.items[0].items.find((a: any) => a.id === comments[0].scope[0].id);
    expect(camera.body.id).toBe(`${BASE}/camera/comment/a1`);
    expect(camera.behavior).toEqual(['hidden']);
    expect(camera.body.type).toBe('PerspectiveCamera');
  });

  test('exports lights with Quantity intensity', () => {
    const settings = makeSettings({
      lights: [
        { type: 'HemisphericLight', position: { x: 0, y: 1, z: 0 }, intensity: 0.5 },
        { type: 'PointLight', position: { x: 1, y: 2, z: 3 }, intensity: 1 },
      ],
    });
    const { manifest, warnings } = exportManifest(makeInput({ settings }));
    const scene = manifest.items[0] as any;
    const lights = scene.items[0].items.filter((a: any) => a.id.includes('/anno/light/'));
    expect(lights.map((l: any) => l.body.type)).toEqual(['AmbientLight', 'PointLight']);
    expect(lights[0].body.intensity).toEqual({
      type: 'Quantity',
      quantityValue: 0.5,
      unit: 'relative',
    });
    expect(lights[1].target.selector[0]).toEqual({ type: 'PointSelector', x: -1, y: 2, z: 3 });
    expect(warnings).toEqual([]);
  });

  test('clamps light intensity to 0..1 with a warning', () => {
    const settings = makeSettings({
      lights: [{ type: 'PointLight', position: { x: 0, y: 1, z: 0 }, intensity: 2.5 }],
    });
    const { manifest, warnings } = exportManifest(makeInput({ settings }));
    const scene = manifest.items[0] as any;
    const light = scene.items[0].items.find((a: any) => a.id.includes('/anno/light/'));
    expect(light.body.intensity.quantityValue).toBe(1);
    expect(warnings).toContain('Light intensity 2.5 clamped to 0..1');
  });

  test('all annotation ids are unique', () => {
    const ids = collectIds(exportManifest(makeInput()).manifest);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('warns about non-public model URLs and unknown formats', () => {
    const { warnings } = exportManifest(makeInput({ modelUrl: 'blob:http://localhost/123' }));
    expect(warnings.some(w => w.includes('not publicly reachable'))).toBe(true);
    expect(warnings.some(w => w.includes('Unknown model format'))).toBe(true);
  });

  test('warns when IDs are not HTTP(S)', () => {
    const { warnings } = exportManifest(makeInput({ manifestId: 'urn:x' }));
    expect(warnings.some(w => w.includes('HTTP(S)') && w.includes('urn:x'))).toBe(true);
    const base = exportManifest(makeInput({ baseId: 'urn:y' })).warnings;
    expect(base.some(w => w.includes('HTTP(S)') && w.includes('urn:y'))).toBe(true);
  });

  test('keeps a comment without relatedPerspective but skips camera and scope', () => {
    const a = makeAnnotation('x1', 1, 'T', 'D', { x: 1, y: 1, z: 1 }) as any;
    delete a.body.content.relatedPerspective;
    const { scene, warnings } = sceneOf(makeInput({ annotations: [a] }));
    const comments = commentsOf(scene);
    expect(comments).toHaveLength(1);
    expect(comments[0].scope).toBeUndefined();
    expect(scene.items[0].items.some((x: any) => x.id.includes('/comment-camera/'))).toBe(false);
    expect(warnings).toContain('Annotation x1: no camera perspective, exported without a camera');
  });

  const invalidVectors: [string, unknown][] = [
    ['missing', undefined],
    ['partial', { x: 1, y: 2 }],
    ['NaN', { x: 1, y: NaN, z: 0 }],
    ['Infinity', { x: Infinity, y: 0, z: 0 }],
  ];
  for (const [name, value] of invalidVectors) {
    test(`skips a comment camera with ${name} perspective position and drops its scope`, () => {
      const a = makeAnnotation('x1', 1, 'T', 'D', { x: 1, y: 1, z: 1 }) as any;
      a.body.content.relatedPerspective.position = value;
      const { scene, warnings } = sceneOf(makeInput({ annotations: [a] }));
      const comments = commentsOf(scene);
      expect(comments).toHaveLength(1);
      expect(comments[0].scope).toBeUndefined();
      expect(scene.items[0].items.some((x: any) => x.id.includes('/comment-camera/'))).toBe(false);
      expect(warnings.some(w => w.startsWith('Annotation x1:') && w.includes('camera'))).toBe(true);
    });

    test(`skips a comment camera with ${name} perspective target`, () => {
      const a = makeAnnotation('x1', 1, 'T', 'D', { x: 1, y: 1, z: 1 }) as any;
      a.body.content.relatedPerspective.target = value;
      const { scene } = sceneOf(makeInput({ annotations: [a] }));
      expect(commentsOf(scene)[0].scope).toBeUndefined();
      expect(scene.items[0].items.some((x: any) => x.id.includes('/comment-camera/'))).toBe(false);
    });

    test(`skips the initial camera with ${name} position or target`, () => {
      for (const key of ['position', 'target'] as const) {
        const settings = makeSettings();
        (settings.cameraPositionInitial as any)[key] = value;
        const { scene, warnings } = sceneOf(makeInput({ settings }));
        expect(scene.items[0].items.some((a: any) => a.id.endsWith('/anno/camera'))).toBe(false);
        expect(warnings.some(w => w.includes('Initial camera'))).toBe(true);
      }
    });
  }

  test('skips a comment without referencePoint', () => {
    const a = makeAnnotation('x1', 1, 'T', 'D', { x: 1, y: 1, z: 1 }) as any;
    delete a.target.selector.referencePoint;
    const { scene, warnings } = sceneOf(makeInput({ annotations: [a] }));
    expect(commentsOf(scene)).toHaveLength(0);
    expect(scene.annotations).toBeUndefined();
    expect(scene.items[0].items.some((x: any) => x.id.includes('/comment-camera/'))).toBe(false);
    expect(warnings).toContain('Annotation x1: no reference point, skipped');
  });

  test('ignores a non-finite light intensity with a warning', () => {
    const settings = makeSettings({
      lights: [{ type: 'PointLight', position: { x: 0, y: 1, z: 0 }, intensity: NaN }],
    });
    const { scene, warnings } = sceneOf(makeInput({ settings }));
    const light = scene.items[0].items.find((a: any) => a.id.includes('/anno/light/'));
    expect(light).toBeDefined();
    expect('intensity' in light.body).toBe(false);
    expect(warnings).toContain('Light 1: invalid intensity ignored');
    expect(warnings.some(w => w.includes('clamped'))).toBe(false);
  });

  test('makes comment ids unique for duplicate and missing _id', () => {
    const mk = (id: unknown, ranking: number) => {
      const a = makeAnnotation('tmp', ranking, `T${ranking}`, 'D', { x: 1, y: 1, z: 1 }) as any;
      a._id = id;
      return a;
    };
    const input = makeInput({
      annotations: [mk('dup', 1), mk('dup', 2), mk(undefined, 3), mk('', 4)],
    });
    const { manifest, warnings } = sceneOf(input);
    const ids = collectIds(manifest);
    expect(new Set(ids).size).toBe(ids.length);
    expect(warnings.length).toBeGreaterThanOrEqual(3);
    expect(warnings.some(w => w.includes('dup'))).toBe(true);
  });

  test('sorts annotations with missing ranking last', () => {
    const a1 = makeAnnotation('r1', 1, 'A', 'D', { x: 1, y: 1, z: 1 }) as any;
    const none = makeAnnotation('rn', 0, 'N', 'D', { x: 1, y: 1, z: 1 }) as any;
    none.ranking = undefined;
    const a2 = makeAnnotation('r2', 2, 'B', 'D', { x: 1, y: 1, z: 1 }) as any;
    const { scene } = sceneOf(makeInput({ annotations: [none, a2, a1] }));
    expect(commentsOf(scene).map((c: any) => c.id)).toEqual([
      `${SCENE}/comment/r1`,
      `${SCENE}/comment/r2`,
      `${SCENE}/comment/rn`,
    ]);
  });

  test('omits scene.annotations when there are no annotations', () => {
    const { scene } = sceneOf(makeInput({ annotations: [] }));
    expect(scene.annotations).toBeUndefined();
  });

  test('omits the initial camera when settings have none', () => {
    const settings = makeSettings({ cameraPositionInitial: undefined } as any);
    const { scene } = sceneOf(makeInput({ settings }));
    expect(scene.items[0].items.some((a: any) => a.id.endsWith('/anno/camera'))).toBe(false);
  });
});

describe('exportManifest – several models', () => {
  const identity = {
    scale: { x: 1, y: 1, z: 1 },
    rotation: { x: 0, y: 0, z: 0 },
    translation: { x: 0, y: 0, z: 0 },
  };
  const models = [
    {
      url: 'https://example.org/whale_mandible.glb',
      transform: { ...identity, translation: { x: 0, y: 0.03, z: 0.05 } },
    },
    {
      url: 'https://example.org/whale_cranium.glb',
      transform: {
        ...identity,
        rotation: { x: 0, y: 90, z: 0 },
        translation: { x: 0, y: 0.18, z: 0 },
      },
    },
  ];

  test('paints one annotation per model, each with its own placement', () => {
    const { scene, warnings } = sceneOf(
      makeInput({ models, modelUrl: undefined, modelTransform: undefined }),
    );
    const paintings = scene.items[0].items.filter(
      (a: any) => a.body?.source?.type === 'Model' || a.body?.type === 'Model',
    );
    expect(paintings).toHaveLength(2);
    expect(paintings.map((a: any) => a.id)).toEqual([
      `${SCENE}/anno/model/1`,
      `${SCENE}/anno/model/2`,
    ]);
    // A model that is only moved stays a plain Model body, positioned by a PointSelector.
    expect(paintings[0].body).toEqual({
      id: models[0].url,
      type: 'Model',
      format: 'model/gltf-binary',
    });
    expect(paintings[0].target.selector).toEqual([
      { type: 'PointSelector', x: 0, y: 0.03, z: 0.05 },
    ]);
    expect(paintings[1].body.transform).toEqual([{ type: 'RotateTransform', x: 0, y: 90, z: 0 }]);
    expect(paintings[1].target.selector).toEqual([{ type: 'PointSelector', x: 0, y: 0.18, z: 0 }]);
    expect(warnings).toEqual([]);
  });

  test('a single entry in models keeps the single-model id', () => {
    const { scene } = sceneOf(
      makeInput({ models: [models[0]], modelUrl: undefined, modelTransform: undefined }),
    );
    expect(scene.items[0].items[0].id).toBe(`${SCENE}/anno/model`);
  });

  test('a model without placement is exported untransformed with a warning', () => {
    const { scene, warnings } = sceneOf(
      makeInput({
        models: [models[0], { url: models[1].url }],
        modelUrl: undefined,
        modelTransform: undefined,
      }),
    );
    expect(scene.items[0].items[1].body).toEqual({
      id: models[1].url,
      type: 'Model',
      format: 'model/gltf-binary',
    });
    expect(warnings.some(w => w.includes(`placement unavailable for ${models[1].url}`))).toBe(true);
  });

  test('warns per model about non-public URLs', () => {
    const { warnings } = sceneOf(
      makeInput({
        models: [models[0], { url: 'blob:abc', transform: identity }],
        modelUrl: undefined,
        modelTransform: undefined,
      }),
    );
    expect(warnings.some(w => w.includes('not publicly reachable: blob:abc'))).toBe(true);
  });

  test('all ids stay unique', () => {
    const { manifest } = exportManifest(
      makeInput({ models, modelUrl: undefined, modelTransform: undefined }),
    );
    const ids = collectIds(manifest);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('exportManifest – Canvases and cameras of an imported scene', () => {
  const canvas = {
    id: 'https://example.org/canvas/1',
    type: 'Canvas',
    width: 2000,
    height: 1500,
    items: [
      {
        id: 'https://example.org/canvas/1/page',
        type: 'AnnotationPage',
        items: [
          {
            id: 'https://example.org/canvas/1/page/anno',
            type: 'Annotation',
            motivation: ['painting'],
            body: { id: 'https://example.org/image.jpg', type: 'Image', format: 'image/jpeg' },
            target: 'https://example.org/canvas/1',
          },
        ],
      },
    ],
  };
  const placed = {
    canvas,
    transforms: [
      { kind: 'scale' as const, value: { x: 0.001, y: 0.001, z: 1 } },
      { kind: 'rotate' as const, value: { x: 0, y: 90, z: 0 } },
    ],
    position: { x: -1, y: 1.5, z: 0 },
  };

  test('paints the Canvas with its transforms and adds it to the Manifest', () => {
    const { manifest, scene, warnings } = sceneOf(makeInput({ canvases: [placed] }));
    const painting = scene.items[0].items.find((a: any) => a.body?.source?.type === 'Canvas');
    expect(painting).toEqual({
      id: `${SCENE}/anno/canvas/1`,
      type: 'Annotation',
      motivation: ['painting'],
      body: {
        id: `${SCENE}/anno/canvas/1/body`,
        type: 'SpecificResource',
        source: { id: canvas.id, type: 'Canvas' },
        transform: [
          { type: 'ScaleTransform', x: 0.001, y: 0.001, z: 1 },
          { type: 'RotateTransform', x: 0, y: 90, z: 0 },
        ],
      },
      target: {
        id: `${SCENE}/anno/canvas/1/target`,
        type: 'SpecificResource',
        source: { id: SCENE, type: 'Scene' },
        selector: [{ type: 'PointSelector', x: -1, y: 1.5, z: 0 }],
      },
    });
    expect(manifest.items).toHaveLength(2);
    expect(manifest.items[1]).toEqual(canvas);
    expect(warnings).toEqual([]);
  });

  test('a Canvas painted twice is listed once', () => {
    const { manifest, scene } = sceneOf(makeInput({ canvases: [placed, { canvas }] }));
    expect(manifest.items).toHaveLength(2);
    const second = scene.items[0].items.find((a: any) => a.id === `${SCENE}/anno/canvas/2`);
    expect(second.body).toEqual({ id: canvas.id, type: 'Canvas' });
    expect(second.target).toEqual({ id: SCENE, type: 'Scene' });
  });

  test('a PolygonZSelector placement is kept with a warning', () => {
    const polygonZ = 'POLYGONZ((0 1 0, 1 1 0, 1 0 0, 0 0 0))';
    const { scene, warnings } = sceneOf(makeInput({ canvases: [{ canvas, polygonZ }] }));
    const painting = scene.items[0].items.find((a: any) => a.id === `${SCENE}/anno/canvas/1`);
    expect(painting.target.selector).toEqual([{ type: 'PolygonZSelector', value: polygonZ }]);
    expect(warnings.some(w => w.includes('PolygonZSelector'))).toBe(true);
  });

  test('skips Canvases without an id', () => {
    const { manifest, warnings } = sceneOf(
      makeInput({ canvases: [{ canvas: { type: 'Canvas' } }] }),
    );
    expect(manifest.items).toHaveLength(1);
    expect(warnings.some(w => w.includes('Canvas 1'))).toBe(true);
  });

  test('a Canvas-only scene does not warn about a missing model', () => {
    const { warnings } = sceneOf(
      makeInput({ modelUrl: undefined, modelTransform: undefined, models: [], canvases: [placed] }),
    );
    expect(warnings.some(w => w.includes('No model'))).toBe(false);
  });

  test('exports an OrthographicCamera with viewHeight instead of the settings camera', () => {
    const { scene } = sceneOf(
      makeInput({
        camera: {
          projection: 'orthographic',
          position: { x: 0, y: 0.5, z: 3.0000000001 },
          target: { x: 0, y: 0.5, z: 0 },
          viewHeight: 1.23456789,
          fieldOfView: 50,
          near: 0.1,
          far: 100,
          label: 'Front',
        },
      }),
    );
    const camera = scene.items[0].items.find((a: any) => a.id === `${SCENE}/anno/camera`);
    expect(camera.body).toEqual({
      id: `${BASE}/camera/initial`,
      type: 'OrthographicCamera',
      label: { none: ['Front'] },
      lookAt: { type: 'PointSelector', x: 0, y: 0.5, z: 0 },
      viewHeight: 1.234568,
      near: 0.1,
      far: 100,
    });
    expect(camera.target.selector).toEqual([{ type: 'PointSelector', x: 0, y: 0.5, z: 3 }]);
  });

  test('exports fieldOfView for a PerspectiveCamera', () => {
    const { scene } = sceneOf(
      makeInput({
        camera: {
          projection: 'perspective',
          position: { x: 1, y: 2, z: 3 },
          target: { x: 0, y: 0, z: 0 },
          fieldOfView: 45,
        },
      }),
    );
    const camera = scene.items[0].items.find((a: any) => a.id === `${SCENE}/anno/camera`);
    expect(camera.body.type).toBe('PerspectiveCamera');
    expect(camera.body.fieldOfView).toBe(45);
    expect(camera.body.viewHeight).toBeUndefined();
  });

  test('camera: null exports no default camera', () => {
    const { scene } = sceneOf(makeInput({ camera: null }));
    expect(scene.items[0].items.some((a: any) => a.id === `${SCENE}/anno/camera`)).toBe(false);
  });

  test('all ids stay unique', () => {
    const { manifest } = exportManifest(makeInput({ canvases: [placed] }));
    const ids = collectIds(manifest);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('exportManifest – languages of an imported manifest', () => {
  const bodies = [
    { value: 'Glove', language: ['en'], format: 'text/plain' },
    { value: 'Guante', language: ['es'], format: 'text/plain' },
  ];
  const annotation = makeAnnotation('glove', 1, 'Glove', '', { x: 1, y: 2, z: 3 });
  const commentSources = { glove: { title: 'Glove', description: '', bodies } };

  test('uses the imported labels of the Manifest and the Scene', () => {
    const labels = {
      manifest: { en: ['Astronaut'], es: ['Astronauta'] },
      scene: { en: ['Scene'] },
    };
    const { manifest, scene } = sceneOf(makeInput({ labels }));
    expect(manifest.label).toEqual(labels.manifest);
    expect(scene.label).toEqual(labels.scene);
  });

  test('the Scene falls back to the Manifest label, without labels to none', () => {
    const { scene } = sceneOf(makeInput({ labels: { manifest: { en: ['Astronaut'] } } }));
    expect(scene.label).toEqual({ en: ['Astronaut'] });
    expect(sceneOf(makeInput()).manifest.label).toEqual({ none: ['Pawn'] });
  });

  test('an unchanged comment keeps its Choice of languages', () => {
    const { scene } = sceneOf(makeInput({ annotations: [annotation], commentSources }));
    expect(commentsOf(scene)[0].body).toEqual({
      type: 'Choice',
      items: bodies.map(body => ({ type: 'TextualBody', ...body })),
    });
  });

  test('a single imported body keeps its language and label', () => {
    const single = [{ value: 'Base of the pawn.', format: 'text/plain', label: { en: ['Base'] } }];
    const { scene } = sceneOf(
      makeInput({
        annotations: [makeAnnotation('base', 1, 'Base', 'Base of the pawn.', { x: 0, y: 0, z: 0 })],
        commentSources: {
          base: { title: 'Base', description: 'Base of the pawn.', bodies: single },
        },
      }),
    );
    expect(commentsOf(scene)[0].body).toEqual({ type: 'TextualBody', ...single[0] });
  });

  test('an edited comment is exported as Kompakkt text without language', () => {
    const edited = makeAnnotation('glove', 1, 'Left glove', '', { x: 1, y: 2, z: 3 });
    const { scene } = sceneOf(makeInput({ annotations: [edited], commentSources }));
    expect(commentsOf(scene)[0].body).toEqual({
      type: 'TextualBody',
      value: 'Left glove',
      format: 'text/markdown',
      label: { none: ['Left glove'] },
    });
  });

  test('the camera keeps its label in all languages', () => {
    const { scene } = sceneOf(
      makeInput({
        camera: {
          projection: 'perspective',
          position: { x: 0, y: 0, z: 5 },
          target: { x: 0, y: 0, z: 0 },
          label: 'Front',
          labelMap: { en: ['Front'], es: ['Frente'] },
        },
      }),
    );
    const camera = scene.items[0].items.find((a: any) => a.id === `${SCENE}/anno/camera`);
    expect(camera.body.label).toEqual({ en: ['Front'], es: ['Frente'] });
  });
});

describe('exportManifest – Kompakkt lights', () => {
  const lightsOf = (lights: any[]) =>
    sceneOf(makeInput({ settings: makeSettings({ lights }) })).scene.items[0].items.filter(
      (a: any) => a.id.includes('/anno/light/'),
    );

  test('maps the current Kompakkt light types', () => {
    const exported = lightsOf([
      { type: 'Ambient', position: { x: 0, y: 0, z: 0 }, intensity: 1 },
      { type: 'Point', position: { x: 1, y: 2, z: 3 }, intensity: 1 },
      { type: 'Spot', position: { x: 0, y: 2, z: 0 }, intensity: 1, angle: Math.PI / 2 },
      { type: 'Directional', position: { x: 0, y: 5, z: 0 }, intensity: 1 },
    ]);
    expect(exported.map((l: any) => l.body.type)).toEqual([
      'AmbientLight',
      'PointLight',
      'SpotLight',
      'DirectionalLight',
    ]);
  });

  test('a Directional light looks along its rotation (+z of Babylon without rotation)', () => {
    const [light] = lightsOf([
      { type: 'Directional', position: { x: 1, y: 5, z: 0 }, intensity: 1 },
    ]);
    // Babylon (1, 5, 0) is IIIF (-1, 5, 0); Babylon +z stays +z in IIIF.
    expect(light.target.selector[0]).toEqual({ type: 'PointSelector', x: -1, y: 5, z: 0 });
    expect(light.body.lookAt).toEqual({ type: 'PointSelector', x: -1, y: 5, z: 1 });
  });

  test('a rotated Spot light looks down and exports its half angle in degrees', () => {
    const [light] = lightsOf([
      {
        type: 'Spot',
        position: { x: 0, y: 2, z: 0 },
        rotation: { x: 90, y: 0, z: 0 },
        intensity: 1,
        angle: Math.PI / 2,
      },
    ]);
    // Pitch 90° turns +z into -y.
    expect(light.body.lookAt).toEqual({ type: 'PointSelector', x: 0, y: 1, z: 0 });
    expect(light.body.angle).toBe(45);
  });

  test('exports the light colour and no direction for Ambient and Point lights', () => {
    const [ambient, point] = lightsOf([
      {
        type: 'Ambient',
        position: { x: 0, y: 0, z: 0 },
        intensity: 1,
        color: { r: 255, g: 128, b: 0, a: 1 },
      },
      {
        type: 'Point',
        position: { x: 0, y: 1, z: 0 },
        intensity: 1,
        rotation: { x: 45, y: 0, z: 0 },
      },
    ]);
    expect(ambient.body.color).toBe('#FF8000');
    expect(ambient.target).toEqual({ id: SCENE, type: 'Scene' });
    expect(ambient.body.lookAt).toBeUndefined();
    expect(point.body.lookAt).toBeUndefined();
  });

  test('still understands the light type names of older settings', () => {
    expect(
      lightsOf([{ type: 'HemisphericLight', position: { x: 0, y: 0, z: 0 }, intensity: 1 }])[0].body
        .type,
    ).toBe('AmbientLight');
  });
});

describe('exportManifest – lights of an imported scene', () => {
  const lightAnnotations = (input: ReturnType<typeof makeInput>) =>
    sceneOf(input).scene.items[0].items.filter((a: any) => a.id.includes('/anno/light/'));

  test('exports the imported lights with colour, intensity, lookAt, angle and transforms', () => {
    const [ambient, spot, directional] = lightAnnotations(
      makeInput({
        lights: [
          { kind: 'ambient', color: { r: 0, g: 255, b: 0 }, intensity: 0.5 },
          {
            kind: 'spot',
            position: { x: 0, y: 3, z: 1 },
            lookAt: { x: 0, y: 0, z: 0 },
            angle: 20,
            intensity: 0.8,
          },
          { kind: 'directional', transforms: [{ kind: 'rotate', value: { x: -45, y: 0, z: 0 } }] },
        ],
      }),
    );
    expect(ambient.body).toEqual({
      type: 'AmbientLight',
      color: '#00FF00',
      intensity: { type: 'Quantity', quantityValue: 0.5, unit: 'relative' },
    });
    expect(ambient.target).toEqual({ id: SCENE, type: 'Scene' });
    expect(spot.body).toEqual({
      type: 'SpotLight',
      intensity: { type: 'Quantity', quantityValue: 0.8, unit: 'relative' },
      lookAt: { type: 'PointSelector', x: 0, y: 0, z: 0 },
      angle: 20,
    });
    expect(spot.target.selector).toEqual([{ type: 'PointSelector', x: 0, y: 3, z: 1 }]);
    expect(directional.body).toEqual({
      id: `${SCENE}/anno/light/3/body`,
      type: 'SpecificResource',
      source: { type: 'DirectionalLight' },
      transform: [{ type: 'RotateTransform', x: -45, y: 0, z: 0 }],
    });
    expect(directional.target).toEqual({ id: SCENE, type: 'Scene' });
  });

  test('lights added in Kompakkt follow the imported ones', () => {
    const lights = lightAnnotations(
      makeInput({
        lights: [{ kind: 'ambient' }],
        settings: makeSettings({
          lights: [{ type: 'Point', position: { x: 0, y: 1, z: 0 }, intensity: 1 }] as any,
        }),
      }),
    );
    expect(lights.map((l: any) => [l.id.split('/anno/')[1], l.body.type])).toEqual([
      ['light/1', 'AmbientLight'],
      ['light/2', 'PointLight'],
    ]);
  });
});

describe('exportManifest – Choice of cameras', () => {
  const ortho = {
    projection: 'orthographic' as const,
    position: { x: 0, y: 3, z: -10 },
    target: { x: 2, y: 1, z: 0 },
    viewHeight: 6.5,
    labelMap: { en: ['Orthographic Camera 1'] },
  };
  const perspective = {
    projection: 'perspective' as const,
    position: { x: 0, y: 3, z: -10 },
    target: { x: 2, y: 1, z: 0 },
    fieldOfView: 50,
    labelMap: { en: ['Perspective Camera 1'] },
  };
  const cameraOf = (input: ReturnType<typeof makeInput>) => {
    const result = sceneOf(input);
    return {
      ...result,
      camera: result.scene.items[0].items.find((a: any) => a.id === `${SCENE}/anno/camera`),
    };
  };

  test('exports the cameras as a Choice with the default first', () => {
    const { camera, warnings } = cameraOf(
      makeInput({ camera: ortho, cameraAlternatives: [perspective] }),
    );
    expect(camera.body).toEqual({
      id: `${BASE}/camera/choice`,
      type: 'Choice',
      items: [
        {
          id: `${BASE}/camera/initial`,
          type: 'OrthographicCamera',
          label: { en: ['Orthographic Camera 1'] },
          lookAt: { type: 'PointSelector', x: 2, y: 1, z: 0 },
          viewHeight: 6.5,
        },
        {
          id: `${BASE}/camera/choice/2`,
          type: 'PerspectiveCamera',
          label: { en: ['Perspective Camera 1'] },
          lookAt: { type: 'PointSelector', x: 2, y: 1, z: 0 },
          fieldOfView: 50,
        },
      ],
    });
    expect(camera.target.selector).toEqual([{ type: 'PointSelector', x: 0, y: 3, z: -10 }]);
    expect(warnings).toEqual([]);
  });

  test('without alternatives the camera stays a plain body', () => {
    expect(cameraOf(makeInput({ camera: ortho, cameraAlternatives: [] })).camera.body.type).toBe(
      'OrthographicCamera',
    );
  });

  test('warns when an alternative stands elsewhere', () => {
    const { warnings } = cameraOf(
      makeInput({
        camera: ortho,
        cameraAlternatives: [{ ...perspective, position: { x: 1, y: 3, z: -10 } }],
      }),
    );
    expect(warnings).toEqual([
      'Camera 2 of the Choice is exported at the position of the default camera',
    ]);
  });

  test('all ids stay unique', () => {
    const { manifest } = exportManifest(
      makeInput({ camera: ortho, cameraAlternatives: [perspective] }),
    );
    const ids = collectIds(manifest);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('exportManifest – activating annotations', () => {
  test('each comment with a camera gets an activating annotation after the comments', () => {
    const scene = exportManifest(makeInput()).manifest.items[0] as any;
    const items = scene.annotations[0].items;
    expect(items.map((a: any) => a.motivation[0])).toEqual([
      'commenting',
      'commenting',
      'activating',
      'activating',
    ]);
    expect(activationsOf(scene)[0]).toEqual({
      id: `${SCENE}/activating/a1`,
      type: 'Annotation',
      motivation: ['activating'],
      target: { id: `${SCENE}/comment/a1`, type: 'Annotation' },
      body: {
        id: `${SCENE}/activating/a1/body`,
        type: 'SpecificResource',
        source: { id: `${SCENE}/comment-camera/a1`, type: 'Annotation' },
        action: ['show', 'enable', 'select'],
      },
    });
    // The activated annotation is the comment's hidden camera.
    const cameras = scene.items[0].items.map((a: any) => a.id);
    expect(cameras).toContain(`${SCENE}/comment-camera/a1`);
  });

  test('a comment without a camera gets no activating annotation', () => {
    const annotation = makeAnnotation('plain', 1, 'Plain', '', { x: 0, y: 0, z: 0 });
    delete (annotation.body.content as any).relatedPerspective;
    const scene = exportManifest(makeInput({ annotations: [annotation] })).manifest.items[0] as any;
    expect(activationsOf(scene)).toEqual([]);
  });
});

describe('exportManifest – SpecificResource ids', () => {
  test('every SpecificResource has an id (required by the 4.0 schema)', () => {
    const { manifest } = exportManifest(
      makeInput({
        settings: makeSettings({
          lights: [{ type: 'Spot', position: { x: 0, y: 1, z: 0 }, intensity: 1, angle: 1 }] as any,
        }),
      }),
    );
    const missing: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`));
      else if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        if (record['type'] === 'SpecificResource' && typeof record['id'] !== 'string')
          missing.push(path);
        for (const [key, v] of Object.entries(record)) walk(v, `${path}.${key}`);
      }
    };
    walk(manifest, 'manifest');
    expect(missing).toEqual([]);
  });
});

describe('exportManifest – activating show/hide steps of an imported scene', () => {
  const models = [
    { url: 'https://example.org/mandible.glb', sourceId: 'src/mandible' },
    { url: 'https://example.org/cranium.glb', sourceId: 'src/cranium', hidden: true },
  ];
  const lights = [
    { kind: 'spot' as const, sourceId: 'src/spot', hidden: true, position: { x: 0, y: 1, z: 0 } },
  ];
  const annotation = makeAnnotation('tooth', 1, 'Tooth', '', { x: 0, y: 0, z: 0 });
  const input = makeInput({
    modelUrl: undefined,
    modelTransform: undefined,
    models,
    lights,
    annotations: [annotation],
    commentActivations: {
      tooth: [
        { sourceId: 'src/cranium', actions: ['show'] },
        { sourceId: 'src/spot', actions: ['show'] },
        { sourceId: 'src/unknown', actions: ['hide'] },
      ],
    },
  });

  test('exports behavior hidden on hidden models and lights', () => {
    const { scene } = sceneOf(input);
    const byId = (id: string) => scene.items[0].items.find((a: any) => a.id === id);
    expect(byId(`${SCENE}/anno/model/1`).behavior).toBeUndefined();
    expect(byId(`${SCENE}/anno/model/2`).behavior).toEqual(['hidden']);
    expect(byId(`${SCENE}/anno/light/1`).behavior).toEqual(['hidden']);
  });

  test('exports one activating annotation per step, after the camera activation, with exported ids', () => {
    const { scene, warnings } = sceneOf(input);
    const activations = activationsOf(scene);
    expect(activations.map((a: any) => a.id)).toEqual([
      `${SCENE}/activating/tooth`,
      `${SCENE}/activating/tooth/step/1`,
      `${SCENE}/activating/tooth/step/2`,
    ]);
    expect(activations[1]).toEqual({
      id: `${SCENE}/activating/tooth/step/1`,
      type: 'Annotation',
      motivation: ['activating'],
      target: { id: `${SCENE}/comment/tooth`, type: 'Annotation' },
      body: {
        id: `${SCENE}/activating/tooth/step/1/body`,
        type: 'SpecificResource',
        source: { id: `${SCENE}/anno/model/2`, type: 'Annotation' },
        action: ['show'],
      },
    });
    expect(activations[2].body.source.id).toBe(`${SCENE}/anno/light/1`);
    expect(warnings).toContain(
      'Annotation tooth: activation of unknown resource src/unknown skipped',
    );
  });
});

describe('exportManifest – comment keys', () => {
  const at = { x: 0, y: 0, z: 0 };

  test('a URL id (imported comment) becomes the comment position; a plain id is kept', () => {
    const scene = exportManifest(
      makeInput({
        annotations: [
          makeAnnotation('https://example.org/iiif/3d/anno7', 1, 'Tooth', '', at),
          makeAnnotation('65a1f0c2e4b0a1b2c3d4e5f6', 2, 'Kompakkt', '', at),
          makeAnnotation('https://example.org/iiif/3d/anno5', 3, 'Hamulus', '', at),
        ],
      }),
    ).manifest.items[0] as any;
    expect(commentsOf(scene).map((c: any) => c.id)).toEqual([
      `${SCENE}/comment/1`,
      `${SCENE}/comment/65a1f0c2e4b0a1b2c3d4e5f6`,
      `${SCENE}/comment/3`,
    ]);
    expect(scene.items[0].items.map((a: any) => a.id)).toContain(`${SCENE}/comment-camera/1`);
    expect(activationsOf(scene).map((a: any) => a.target.id)).toContain(`${SCENE}/comment/3`);
  });

  test('a short key does not collide with a plain id of the same value', () => {
    const scene = exportManifest(
      makeInput({
        annotations: [
          makeAnnotation('2', 1, 'Plain', '', at),
          makeAnnotation('https://example.org/anno', 2, 'Imported', '', at),
        ],
      }),
    ).manifest.items[0] as any;
    expect(commentsOf(scene).map((c: any) => c.id)).toEqual([
      `${SCENE}/comment/2`,
      `${SCENE}/comment/2-2`,
    ]);
  });

  test('show/hide steps and languages still apply to comments with short keys', () => {
    const { scene } = sceneOf(
      makeInput({
        modelUrl: undefined,
        modelTransform: undefined,
        models: [{ url: 'https://example.org/m.glb', sourceId: 'src/m' }],
        annotations: [makeAnnotation('https://example.org/anno7', 1, 'Tooth', '', at)],
        commentActivations: {
          'https://example.org/anno7': [{ sourceId: 'src/m', actions: ['hide'] }],
        },
        commentSources: {
          'https://example.org/anno7': {
            title: 'Tooth',
            description: '',
            bodies: [{ value: 'Tooth', language: ['en'] }],
          },
        },
      }),
    );
    expect(commentsOf(scene)[0].body).toEqual({
      type: 'TextualBody',
      value: 'Tooth',
      language: ['en'],
    });
    expect(activationsOf(scene).map((a: any) => a.id)).toEqual([
      `${SCENE}/activating/1`,
      `${SCENE}/activating/1/step/1`,
    ]);
  });
});

describe('exportManifest – descriptive properties', () => {
  test('writes the descriptive properties onto the Manifest', () => {
    const descriptive = {
      summary: { none: ['A summary'] },
      metadata: [{ label: { en: ['Title'] }, value: { none: ['Pawn'] } }],
      requiredStatement: { label: { en: ['Attribution'] }, value: { none: ['Kompakkt'] } },
      rights: 'http://creativecommons.org/licenses/by/4.0/',
    };
    const { manifest } = exportManifest(makeInput({ descriptive }));
    expect(manifest.summary).toEqual(descriptive.summary);
    expect(manifest.metadata).toEqual(descriptive.metadata);
    expect(manifest.requiredStatement).toEqual(descriptive.requiredStatement);
    expect(manifest.rights).toBe(descriptive.rights);
    expect(Object.keys(manifest).indexOf('items')).toBeGreaterThan(
      Object.keys(manifest).indexOf('rights'),
    );
  });
});
