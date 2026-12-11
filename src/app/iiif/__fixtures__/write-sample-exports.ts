/**
 * Writes sample IIIF manifests produced by the exporter, for the IIIF Presentation Validator in CI
 * (.github/workflows/iiif-validate.yml). Covers every kind of resource the exporter can write.
 *
 * Usage: bun run iiif:sample-exports [output directory, default tmp/iiif-exports]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { exportManifest, type ManifestExportInput } from '../exporter';
import { digitalEntityToDescriptive } from '../metadata';
import { makeAnnotation, makeInput, makeSettings } from './export-input';

const outDir = process.argv[2] ?? 'tmp/iiif-exports';
mkdirSync(outDir, { recursive: true });

const samples: Record<string, ManifestExportInput> = {
  // A Kompakkt object: one model, comments with cameras (scope + activating), all light types.
  'kompakkt-object': makeInput({
    // Descriptive metadata from a Kompakkt digital entity.
    descriptive: digitalEntityToDescriptive({
      _id: 'de1',
      title: 'Pawn',
      description: 'A chess pawn, scanned for testing.',
      type: 'model',
      objecttype: 'Game piece',
      licence: 'BY-SA',
      licenceAttribution: 'Kompakkt, CC BY-SA 4.0',
      discipline: ['Testing'],
      tags: [{ _id: 't1', value: 'chess' }],
      persons: [{ _id: 'p1', prename: 'Ada', name: 'Lovelace', roles: { de1: ['CREATOR'] } }],
      institutions: [],
      externalId: [],
      externalLink: [{ description: 'Kompakkt', value: 'https://kompakkt.de' }],
    } as any),
    settings: makeSettings({
      lights: [
        {
          type: 'Ambient',
          position: { x: 0, y: 0, z: 0 },
          intensity: 0.6,
          color: { r: 255, g: 255, b: 255, a: 1 },
        },
        { type: 'Point', position: { x: 1, y: 2, z: 3 }, intensity: 0.8 },
        {
          type: 'Spot',
          position: { x: 0, y: 3, z: 0 },
          rotation: { x: 90, y: 0, z: 0 },
          intensity: 1,
          angle: Math.PI / 3,
        },
        {
          type: 'Directional',
          position: { x: 0, y: 5, z: 0 },
          rotation: { x: 30, y: 45, z: 0 },
          intensity: 0.7,
        },
      ] as any,
    }),
  }),

  // An imported IIIF scene: several models, a Canvas, a Choice of cameras, lights as in the
  // manifest, labels, a comment in several languages and hidden resources it shows.
  'imported-scene': makeInput({
    modelUrl: undefined,
    modelTransform: undefined,
    models: [
      {
        url: 'https://example.org/whale_mandible.glb',
        transform: {
          scale: { x: 1, y: 1, z: 1 },
          rotation: { x: 0, y: 90, z: 0 },
          translation: { x: 0, y: 0.18, z: 0 },
        },
      },
      { url: 'https://example.org/whale_cranium.glb', sourceId: 'src/cranium', hidden: true },
    ],
    canvases: [
      {
        canvas: {
          id: 'https://example.org/canvas/1',
          type: 'Canvas',
          width: 400,
          height: 300,
          items: [],
        },
        transforms: [{ kind: 'scale', value: { x: 0.01, y: 0.01, z: 1 } }],
        position: { x: -2, y: 3, z: 0 },
      },
    ],
    camera: {
      projection: 'orthographic',
      position: { x: 0, y: 3, z: -10 },
      target: { x: 2, y: 1, z: 0 },
      viewHeight: 6.5,
      labelMap: { en: ['Orthographic camera'] },
    },
    cameraAlternatives: [
      {
        projection: 'perspective',
        position: { x: 0, y: 3, z: -10 },
        target: { x: 2, y: 1, z: 0 },
        fieldOfView: 50,
        near: 0.1,
        far: 2000,
      },
    ],
    lights: [
      { kind: 'ambient', label: { en: ['Green'] }, color: { r: 0, g: 255, b: 0 }, intensity: 0.5 },
      {
        kind: 'spot',
        sourceId: 'src/spot',
        hidden: true,
        position: { x: 0, y: 3, z: 1 },
        lookAt: { x: 0, y: 0, z: 0 },
        angle: 20,
        intensity: 0.8,
      },
      { kind: 'directional', transforms: [{ kind: 'rotate', value: { x: -45, y: 0, z: 0 } }] },
    ],
    labels: { manifest: { en: ['Whale'], es: ['Ballena'] } },
    annotations: [makeAnnotation('tooth', 1, 'Tooth', '', { x: 0, y: 0.07, z: 0.23 })],
    // Show/hide steps of imported activating annotations (comment "tooth").
    commentActivations: {
      tooth: [
        { sourceId: 'src/cranium', actions: ['show'] },
        { sourceId: 'src/spot', actions: ['show'] },
      ],
    },
    commentSources: {
      tooth: {
        title: 'Tooth',
        description: '',
        bodies: [
          { value: 'Tooth', language: ['en'], format: 'text/plain' },
          { value: 'Diente', language: ['es'], format: 'text/plain' },
        ],
      },
    },
  }),
};

for (const [name, input] of Object.entries(samples)) {
  const { manifest } = exportManifest(input);
  await Bun.write(join(outDir, `${name}.json`), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote ${join(outDir, `${name}.json`)}`);
}
