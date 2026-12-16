/**
 * Pure steps of the IIIF export around `exportManifest`: what an imported IIIF scene contributes
 * to the export, the manifest ids and the file name. Babylon-dependent parts (the effective
 * placement of loaded models) are passed in, so these functions can be tested on their own.
 */
import type { AbstractMesh } from '@babylonjs/core';
import type { ManifestExportInput } from './exporter';
import type { IIIFSceneExport } from './import.service';
import type { IIIFSceneModel } from './model';
import type { IIIFModelTransform } from './placement';

/** Effective placement of a loaded model in IIIF space (see loaded-model-placement.ts). */
export type PlacementOf = (meshes: AbstractMesh[]) => {
  transform?: IIIFModelTransform;
  warnings: string[];
};

export type SceneExportInput = Pick<
  ManifestExportInput,
  | 'models'
  | 'canvases'
  | 'camera'
  | 'cameraAlternatives'
  | 'lights'
  | 'audio'
  | 'labels'
  | 'commentSources'
  | 'commentActivations'
  | 'interactions'
  | 'duration'
>;

/**
 * Export input of an imported IIIF scene: every model where it is displayed, the Canvases as
 * placed in the manifest, the manifest's default camera (none: the importer places it), its
 * lights, and the labels, comment texts and activations of the manifest. Labels apply only while
 * the entity name is unchanged.
 */
export const importedSceneExportInput = (
  scene: IIIFSceneExport,
  entityName: string,
  { toAbsolute, placementOf }: { toAbsolute: (url: string) => string; placementOf: PlacementOf },
): { input: SceneExportInput; warnings: string[] } => {
  const warnings: string[] = [];
  const input: SceneExportInput = {
    ...(scene.duration ? { duration: scene.duration } : {}),
    models: scene.models.map(model => {
      const placement = placementOf(model.meshes);
      warnings.push(...placement.warnings);
      return {
        url: toAbsolute(model.url),
        transform: placement.transform,
        sourceId: model.annotationId,
        ...(model.hidden ? { hidden: true } : {}),
        ...(model.during ? { during: model.during } : {}),
      };
    }),
    canvases: scene.canvases.map(({ canvas, transforms, position, polygonZ }) => ({
      canvas,
      transforms,
      position,
      polygonZ,
    })),
    camera: scene.describeCamera?.() ?? null,
    cameraAlternatives: scene.describeCameraAlternatives(),
    lights: scene.describeLights(),
    audio: scene.describeAudio(),
    labels: entityName === scene.name ? scene.labels : undefined,
    commentActivations: Object.fromEntries(
      scene.comments
        .filter(comment => comment.activationSteps?.length)
        .map(comment => [
          comment.annotationId,
          comment.activationSteps!.map(step => ({
            sourceId: step.annotationId,
            actions: step.actions,
          })),
        ]),
    ),
    commentSources: Object.fromEntries(
      scene.comments.map(
        ({ annotationId, title, description, bodies, anchorAnnotationId, point, time, during }) => [
          annotationId,
          {
            title,
            description,
            bodies: bodies ?? [],
            ...(anchorAnnotationId ? { anchor: { sourceId: anchorAnnotationId, point } } : {}),
            ...(time !== undefined ? { time } : {}),
            ...(during ? { during } : {}),
          },
        ],
      ),
    ),
    interactions: scene.interactions.map(({ annotationId, targets, disabled, steps, at }) => ({
      sourceId: annotationId,
      targets,
      disabled,
      ...(at ? { at } : {}),
      steps: steps.map(({ annotationId: sourceId, actions, animation }) => ({
        sourceId,
        actions,
        ...(animation ? { animation } : {}),
      })),
    })),
  };
  return { input, warnings };
};

/**
 * Manifest id (the viewer URL of the entity) and the prefix of all other ids, from the URL of
 * the page the viewer runs on.
 */
export const manifestIds = (pageUrl: string, entityId: string) => {
  const url = new URL(pageUrl);
  const viewerBase = `${url.origin}${url.pathname.replace(/[^/]*$/, '')}`;
  const id = encodeURIComponent(entityId);
  return { manifestId: `${viewerBase}?entity=${id}`, baseId: `${viewerBase}iiif/${id}` };
};

/** File name of the exported manifest, from the entity name. */
export const manifestFileName = (entityName: string) =>
  `${entityName.replace(/[^\w-]+/g, '_') || 'entity'}-iiif-manifest.json`;

/**
 * The export data of an imported scene after its timing was edited: the duration, the presence
 * of the models, and the comments and interactions with their times. Lights and audio are
 * described by the scene builder with the edited timing (see rebuildTimeline).
 */
export const withSceneTiming = <T extends IIIFSceneExport>(scene: T, model: IIIFSceneModel): T => {
  const { duration: _duration, ...rest } = scene;
  const during = new Map(model.models.map(item => [item.annotationId, item.during]));
  return {
    ...rest,
    ...(model.duration ? { duration: model.duration } : {}),
    models: scene.models.map(loaded => {
      const { during: _old, ...base } = loaded;
      const range = during.get(loaded.annotationId);
      return range ? { ...base, during: range } : base;
    }),
    comments: model.comments,
    interactions: model.interactions ?? [],
  } as T;
};
