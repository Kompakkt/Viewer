import { describe, expect, test } from 'bun:test';
import type { AbstractMesh } from '@babylonjs/core';
import type { IIIFSceneExport } from './import.service';
import { importedSceneExportInput, manifestFileName, manifestIds } from './scene-export';

const meshA = { name: 'a' } as unknown as AbstractMesh;
const meshB = { name: 'b' } as unknown as AbstractMesh;

const scene = (overrides: Partial<IIIFSceneExport> = {}): IIIFSceneExport => ({
  name: 'Whale',
  labels: { manifest: { en: ['Whale'], de: ['Wal'] } },
  models: [
    { url: 'models/cranium.glb', meshes: [meshA], annotationId: 'p1' },
    { url: 'https://x/mandible.glb', meshes: [meshB], annotationId: 'p2', hidden: true },
  ],
  canvases: [],
  comments: [
    {
      annotationId: 'c1',
      title: 'Hamulus',
      description: 'Hides the mandible',
      bodies: [{ value: 'Hamulus', language: 'en' }],
      point: { x: 0, y: 0, z: 0 },
      activationSteps: [{ annotationId: 'p2', actions: ['hide'] }],
    },
    { annotationId: 'c2', title: 'Tooth', description: '', point: { x: 1, y: 0, z: 0 } },
  ],
  interactions: [],
  describeCameraAlternatives: () => [],
  describeLights: () => [],
  describeAudio: () => [],
  activateComment: () => {},
  ...overrides,
});

const translation = (x: number) => ({
  scale: { x: 1, y: 1, z: 1 },
  rotation: { x: 0, y: 0, z: 0 },
  translation: { x, y: 0, z: 0 },
});

const options = {
  toAbsolute: (url: string) => new URL(url, 'https://viewer.example/viewer/').toString(),
  placementOf: (meshes: AbstractMesh[]) =>
    meshes[0] === meshA
      ? { transform: translation(1), warnings: [] }
      : { transform: translation(2), warnings: ['scaled unevenly'] },
};

describe('importedSceneExportInput', () => {
  test('exports every model where it is displayed, with absolute URLs', () => {
    const { input, warnings } = importedSceneExportInput(scene(), 'Whale', options);
    expect(input.models).toEqual([
      {
        url: 'https://viewer.example/viewer/models/cranium.glb',
        transform: translation(1),
        sourceId: 'p1',
      },
      { url: 'https://x/mandible.glb', transform: translation(2), sourceId: 'p2', hidden: true },
    ]);
    expect(warnings).toEqual(['scaled unevenly']);
  });

  test('keeps labels only while the entity name is unchanged', () => {
    expect(importedSceneExportInput(scene(), 'Whale', options).input.labels).toEqual({
      manifest: { en: ['Whale'], de: ['Wal'] },
    });
    expect(importedSceneExportInput(scene(), 'Renamed', options).input.labels).toBeUndefined();
  });

  test('passes comment texts and activations by comment id', () => {
    const { input } = importedSceneExportInput(scene(), 'Whale', options);
    expect(input.commentSources).toEqual({
      c1: {
        title: 'Hamulus',
        description: 'Hides the mandible',
        bodies: [{ value: 'Hamulus', language: 'en' }],
      },
      c2: { title: 'Tooth', description: '', bodies: [] },
    });
    expect(input.commentActivations).toEqual({ c1: [{ sourceId: 'p2', actions: ['hide'] }] });
  });

  test('exports no default camera when the manifest has none', () => {
    expect(importedSceneExportInput(scene(), 'Whale', options).input.camera).toBeNull();
    const camera = { type: 'PerspectiveCamera', position: { x: 0, y: 0, z: 5 } } as never;
    const withCamera = scene({ describeCamera: () => camera });
    expect(importedSceneExportInput(withCamera, 'Whale', options).input.camera).toBe(camera);
  });
});

describe('manifestIds', () => {
  test('derive from the viewer URL without the page and query', () => {
    expect(manifestIds('https://kompakkt.de/viewer/index.html?entity=x&mode=open', 'a b')).toEqual({
      manifestId: 'https://kompakkt.de/viewer/?entity=a%20b',
      baseId: 'https://kompakkt.de/viewer/iiif/a%20b',
    });
  });
});

describe('manifestFileName', () => {
  test('replaces characters that are not safe in file names', () => {
    expect(manifestFileName('Kleid im "griechischen Schnitt", um 1800')).toBe(
      'Kleid_im_griechischen_Schnitt_um_1800-iiif-manifest.json',
    );
    expect(manifestFileName('')).toBe('entity-iiif-manifest.json');
  });
});
