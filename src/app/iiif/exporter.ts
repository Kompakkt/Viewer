import type { IAnnotation, IEntitySettings } from '@kompakkt/common';
import { rgbToHex } from './color';
import {
  arcRotateToCartesian,
  pointToIIIF,
  rotationToIIIF,
  toVec3,
  type Vec3,
} from './coordinates';
import { NO_LANGUAGE } from './language';
import { formatTimeFragment } from './time';
import type { RGB } from './color';
import type { DescriptiveProperties } from './metadata';
import type {
  AudioKind,
  CameraProjection,
  IIIFAudioSource,
  IIIFTextBody,
  IIIFTimeRange,
  IIIFTransform,
  LightKind,
} from './model';
import {
  kompakktLightDirection,
  modelTransformToIIIFTransforms,
  type IIIFModelTransform,
} from './placement';
import {
  PRESENTATION_4_CONTEXT,
  type Annotation,
  type AnnotationBody,
  type LanguageMap,
  type Manifest,
  type PointSelector,
  type Quantity,
  type Reference,
  type Resource,
  type Scene,
  type Transform,
} from './types';

export interface ExportModel {
  /** absolute URL of the model */
  url: string;
  /** Effective placement in IIIF space (see `modelTransform`); without it, no transform is exported. */
  transform?: IIIFModelTransform;
  /** id of the painting annotation in an imported manifest, for `commentActivations` */
  sourceId?: string;
  /** behavior: ["hidden"] (shown by an activating annotation) */
  hidden?: boolean;
  /** `t=` of the target (exported only with `duration`) */
  during?: IIIFTimeRange;
}

/** A show/hide step of an imported activating annotation; `sourceId` names a model or light. */
export interface ExportActivationStep {
  sourceId: string;
  actions: string[];
}

/**
 * An interactive activating annotation of an imported scene (see IIIFInteraction). All ids are
 * those of the imported manifest: `sourceId` the activating annotation itself, `targets` models or
 * comments, the steps' `sourceId` models, lights or other interactions.
 */
export interface ExportInteraction {
  sourceId: string;
  targets: string[];
  disabled: boolean;
  steps: Array<ExportActivationStep & { animation?: { name: string; speed?: number } }>;
  /** runs when the playhead reaches it (`scene#t=…`, exported only with `duration`) */
  at?: IIIFTimeRange;
}

/** A Canvas painted into the Scene (from an imported IIIF scene). All vectors in IIIF space. */
export interface ExportCanvas {
  /** Canvas JSON as in the imported manifest; added to the Manifest's items. */
  canvas: Record<string, any>;
  /** Body transforms of the painting annotation, in document order */
  transforms?: IIIFTransform[];
  /** PointSelector of the target (top-left corner of the Canvas) */
  position?: Vec3;
  /** Older draft form: corners as PolygonZSelector value; exported unchanged */
  polygonZ?: string;
}

/** Default camera as displayed (from an imported IIIF scene), IIIF space. */
export interface ExportCamera {
  projection: CameraProjection;
  position: Vec3;
  target: Vec3;
  /** OrthographicCamera: height of the view in Scene units */
  viewHeight?: number;
  /** PerspectiveCamera: degrees */
  fieldOfView?: number;
  near?: number;
  far?: number;
  label?: string;
  /** label in all languages (from the manifest); preferred over `label` */
  labelMap?: LanguageMap;
}

/** A light of an imported IIIF scene, IIIF space. */
export interface ExportLight {
  kind: LightKind;
  /** id of the painting annotation in an imported manifest, for `commentActivations` */
  sourceId?: string;
  /** behavior: ["hidden"] (switched on by an activating annotation) */
  hidden?: boolean;
  label?: LanguageMap;
  /** PointSelector of the target */
  position?: Vec3;
  /** Point the light looks at (a lookAt annotation is resolved to its position) */
  lookAt?: Vec3;
  /** Body transforms as imported (e.g. a RotateTransform giving the direction) */
  transforms?: IIIFTransform[];
  color?: RGB;
  intensity?: number;
  /** SpotLight: half angle in degrees */
  angle?: number;
  /** `t=` of the target (exported only with `duration`) */
  during?: IIIFTimeRange;
}

/** An audio emitter of an imported IIIF scene, IIIF space. */
export interface ExportAudio {
  kind: AudioKind;
  /** id of the painting annotation in the imported manifest, for activating annotations */
  sourceId?: string;
  /** the Audio content resource */
  source: IIIFAudioSource;
  /** behavior: ["hidden"] */
  hidden?: boolean;
  label?: LanguageMap;
  /** PointSelector of the target (PointAudio, SpotAudio) */
  position?: Vec3;
  /** SpotAudio: the point it is directed at */
  lookAt?: Vec3;
  transforms?: IIIFTransform[];
  /** relative, 0..1 */
  volume?: number;
  /** SpotAudio: half angle in degrees */
  angle?: number;
  timeMode?: string;
  /** `t=` of the target (exported only with `duration`) */
  during?: IIIFTimeRange;
}

/** A comment as imported from a manifest, to export it again with its languages. */
export interface CommentSource {
  /** title and description shown in Kompakkt for this comment */
  title: string;
  description: string;
  /** TextualBodies as in the imported manifest */
  bodies: IIIFTextBody[];
  /**
   * The comment targeted a painting annotation (`sourceId`, a model) and was anchored at `point`
   * (IIIF space): while it stays there, it is exported targeting the model again.
   */
  anchor?: { sourceId: string; point: Vec3 };
  /** PointSelector `instant` */
  time?: number;
  /** `t=` of the target */
  during?: IIIFTimeRange;
}

export interface ManifestExportInput {
  /** seconds: the Scene's duration (an imported Scene with a timeline) */
  duration?: number;
  entityId: string;
  entityName: string;
  /** absolute URL of the model (single-model entities; ignored when `models` is given) */
  modelUrl?: string;
  settings: IEntitySettings;
  /**
   * Effective placement of the model in IIIF space (Scale → Rotate → Translate), derived from the
   * Babylon world matrices (see placement.ts / loaded-model-placement.ts). Kompakkt auto-places
   * models (bounding-box minimum to the origin, pivot at the bounding-box center), so
   * `settings.scale/rotation/translate` alone do not describe where the model is displayed.
   * Without it, the exporter falls back to the settings with a warning.
   */
  modelTransform?: IIIFModelTransform;
  /** Several models (e.g. an imported multi-model IIIF scene), painted in this order. */
  models?: ExportModel[];
  /** Canvases painted into the Scene, in this order. */
  canvases?: ExportCanvas[];
  /**
   * Default camera that replaces `settings.cameraPositionInitial`; `null` exports no default
   * camera (e.g. an imported scene without one, where the importer positions the camera itself).
   */
  camera?: ExportCamera | null;
  /**
   * Further cameras of a Choice with `camera` (e.g. an imported Choice of cameras): exported as
   * a Choice body with `camera` first (the default). The cameras of a Choice share the
   * annotation's target, i.e. the position of `camera`.
   */
  cameraAlternatives?: ExportCamera[];
  /** Lights of an imported scene, exported before `settings.lights` (lights added in Kompakkt) */
  lights?: ExportLight[];
  /** Audio emitters of an imported scene */
  audio?: ExportAudio[];
  annotations: IAnnotation[];
  /**
   * Descriptive properties of the Manifest: summary, metadata, requiredStatement, rights, … (from
   * Kompakkt's metadata, or as in an imported manifest).
   */
  descriptive?: DescriptiveProperties;
  /**
   * Labels of an imported manifest in all languages; replace `{ none: [entityName] }`.
   */
  labels?: { manifest?: LanguageMap; scene?: LanguageMap };
  /**
   * Imported comments by annotation id: a comment whose title and description are unchanged is
   * exported with its original TextualBodies (languages, formats, a Choice of languages).
   */
  commentSources?: Record<string, CommentSource>;
  /**
   * Show/hide steps of imported activating annotations, by comment (annotation id), in order.
   * Each step is exported as an activating annotation targeting the comment.
   */
  commentActivations?: Record<string, ExportActivationStep[]>;
  /**
   * Interactive activating annotations of an imported scene, exported as in the specification's
   * light switch: one activating annotation per interaction with a List of steps as its body.
   */
  interactions?: ExportInteraction[];
  /** HTTP(S) viewer URL of the entity, used as manifest id */
  manifestId: string;
  /** HTTP(S) prefix for all other ids */
  baseId: string;
}

export interface ManifestExportResult {
  manifest: Manifest;
  warnings: string[];
}

const MODEL_FORMATS: Record<string, string> = {
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  obj: 'model/obj',
  stl: 'model/stl',
  ply: 'model/ply',
};

export const modelFormatFromUrl = (url: string): string | undefined => {
  const path = url.split(/[?#]/)[0];
  const dot = path.lastIndexOf('.');
  return dot < 0 ? undefined : MODEL_FORMATS[path.slice(dot + 1).toLowerCase()];
};

const isHttpUrl = (url: string): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

export const isPublicUrl = (url: string): boolean => {
  try {
    const { hostname } = new URL(url);
    return isHttpUrl(url) && !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
};

/** Kompakkt light type → IIIF light type */
/** Kompakkt light type (current names, and the Babylon class names of older settings) → IIIF */
const LIGHT_TYPES: Record<string, string> = {
  Ambient: 'AmbientLight',
  Point: 'PointLight',
  Spot: 'SpotLight',
  Directional: 'DirectionalLight',
  HemisphericLight: 'AmbientLight',
  PointLight: 'PointLight',
  SpotLight: 'SpotLight',
  DirectionalLight: 'DirectionalLight',
};

const RAD_TO_DEG = 180 / Math.PI;

const pointSelector = (p: Vec3): PointSelector => ({
  type: 'PointSelector',
  x: p.x,
  y: p.y,
  z: p.z,
});

/** Like toVec3, but undefined unless all three components are present and finite. */
const finiteVec3 = (value: unknown): Vec3 | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const pick = (key: 'x' | 'y' | 'z') => {
    const raw = record[key] ?? record[`_${key}`];
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
  };
  const [x, y, z] = [pick('x'), pick('y'), pick('z')];
  return x === undefined || y === undefined || z === undefined ? undefined : { x, y, z };
};

/** Kompakkt camera (alpha/beta/radius + target, Babylon) → Cartesian IIIF points; undefined if incomplete. */
const cameraPoints = (arcPosition: unknown, rawTarget: unknown) => {
  const arc = finiteVec3(arcPosition);
  const target = finiteVec3(rawTarget);
  if (!arc || !target) return undefined;
  const position = arcRotateToCartesian({ alpha: arc.x, beta: arc.y, radius: arc.z }, target);
  if (![position.x, position.y, position.z].every(Number.isFinite)) return undefined;
  return { position: pointToIIIF(position), target: pointToIIIF(target) };
};

/** Rounds float noise of displayed camera values to 6 decimals; avoids -0. */
const round6 = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
const round6Vec = (v: Vec3): Vec3 => ({ x: round6(v.x), y: round6(v.y), z: round6(v.z) });

const isSpecificResource = (value: unknown): value is { id?: string; type: string } =>
  !!value && typeof value === 'object' && (value as { type?: unknown }).type === 'SpecificResource';

/** Gives the annotation's SpecificResource target and body ids (`<annotation>/target`, `/body`). */
const withSpecificResourceIds = (annotation: Annotation) => {
  const name = (base: string, list: unknown[], index: number) =>
    list.length > 1 ? `${annotation.id}/${base}/${index + 1}` : `${annotation.id}/${base}`;
  const targets = Array.isArray(annotation.target) ? annotation.target : [annotation.target];
  targets.forEach((target, index) => {
    if (isSpecificResource(target) && !target.id) target.id = name('target', targets, index);
  });
  const bodies =
    annotation.body === undefined
      ? []
      : Array.isArray(annotation.body)
        ? annotation.body
        : [annotation.body];
  bodies.forEach((body, index) => {
    if (isSpecificResource(body) && !body.id) body.id = name('body', bodies, index);
  });
};

/** The TextualBodies of an imported comment: one body, or a Choice (e.g. of languages). */
const sourceBody = (bodies: IIIFTextBody[]): AnnotationBody => {
  const items = bodies.map(({ value, language, format, label }) => ({
    type: 'TextualBody' as const,
    value,
    ...(language ? { language } : {}),
    ...(format ? { format } : {}),
    ...(label ? { label } : {}),
  }));
  return items.length === 1 ? items[0] : { type: 'Choice', items };
};

const TRANSFORM_TYPES = {
  scale: 'ScaleTransform',
  rotate: 'RotateTransform',
  translate: 'TranslateTransform',
} as const;

const iiifTransforms = (transforms: IIIFTransform[] = []): Transform[] =>
  transforms.map(({ kind, value }) => ({ type: TRANSFORM_TYPES[kind], ...value }));

/** What all parts of one export share: ids, the Scene reference, warnings and id mappings. */
interface ExportContext {
  input: ManifestExportInput;
  settings: IEntitySettings;
  baseId: string;
  sceneId: string;
  sceneRef: Reference;
  warnings: string[];
  /**
   * Imported annotation id → id of the exported annotation (painting annotations, comments and
   * interactions), for activating annotations
   */
  exportedIds: Map<string, string>;
}

/** Target at a point of the Scene. */
const placedAt = (ctx: ExportContext, p: Vec3) => ({
  type: 'SpecificResource' as const,
  source: ctx.sceneRef,
  selector: [pointSelector(p)],
});

/** A temporal FragmentSelector (media fragment `t=start,end`) */
const timeSelector = (range: IIIFTimeRange) => ({
  type: 'FragmentSelector',
  conformsTo: 'http://www.w3.org/TR/media-frags/',
  value: formatTimeFragment(range),
});

/**
 * Target in the Scene: at a point and/or during an interval of its timeline (only in a Scene with a
 * duration), as in the specification: a Scene URL fragment for an interval alone, a PointSelector
 * (with its `instant`) and a temporal FragmentSelector otherwise.
 */
const placedIn = (
  ctx: ExportContext,
  position: Vec3 | undefined,
  during?: IIIFTimeRange,
  instant?: number,
) => {
  const time = ctx.input.duration ? during : undefined;
  const at = ctx.input.duration ? instant : undefined;
  if (!position && !time) return ctx.sceneRef;
  if (!position) return { id: `${ctx.sceneId}#${formatTimeFragment(time!)}`, type: 'Scene' };
  return {
    type: 'SpecificResource' as const,
    source: ctx.sceneRef,
    selector: [
      { ...pointSelector(position), ...(at !== undefined ? { instant: at } : {}) },
      ...(time ? [timeSelector(time)] : []),
    ],
  };
};

/** Returns undefined (and the caller warns) if the camera vectors are incomplete. */
const cameraAnnotation = (
  ctx: ExportContext,
  id: string,
  bodyId: string,
  arcPosition: unknown,
  rawTarget: unknown,
  extra: Partial<Annotation> = {},
): Annotation | undefined => {
  const points = cameraPoints(arcPosition, rawTarget);
  if (!points) return undefined;
  return {
    id,
    type: 'Annotation',
    motivation: ['painting'],
    body: { id: bodyId, type: 'PerspectiveCamera', lookAt: pointSelector(points.target) },
    target: placedAt(ctx, points.position),
    ...extra,
  };
};

/** Settings transforms, for a single model whose effective placement is unknown. */
const settingsTransforms = (ctx: ExportContext): Transform[] => {
  const { settings } = ctx;
  ctx.warnings.push(
    "Effective model placement unavailable: exporting settings transforms, which ignore Kompakkt's auto-placement",
  );
  const transforms: Transform[] = [];
  const scale = settings.scale;
  if (scale && (scale.x !== 1 || scale.y !== 1 || scale.z !== 1)) {
    transforms.push({ type: 'ScaleTransform', x: scale.x, y: scale.y, z: scale.z });
  }
  const rotation = toVec3(settings.rotation);
  if (rotation.x || rotation.y || rotation.z) {
    transforms.push({ type: 'RotateTransform', ...rotationToIIIF(rotation) });
  }
  const translate = toVec3(settings.translate);
  if (translate.x || translate.y || translate.z) {
    transforms.push({ type: 'TranslateTransform', ...pointToIIIF(translate) });
  }
  return transforms;
};

/** Painting annotations of the models (one model, or the models of an imported scene). */
const exportModels = (ctx: ExportContext): Annotation[] => {
  const { input, sceneId, warnings } = ctx;
  const multiModel = !!input.models;
  const models: ExportModel[] =
    input.models ??
    (input.modelUrl ? [{ url: input.modelUrl, transform: input.modelTransform }] : []);
  if (!models.length && !input.canvases?.length) warnings.push('No model to export');

  return models.map((model, index) => {
    if (!isPublicUrl(model.url)) warnings.push(`Model URL is not publicly reachable: ${model.url}`);
    const format = modelFormatFromUrl(model.url);
    if (!format) warnings.push(`Unknown model format for ${model.url}`);
    const modelResource = { id: model.url, type: 'Model', ...(format ? { format } : {}) };

    let transforms: Transform[] = [];
    if (model.transform)
      transforms = iiifTransforms(modelTransformToIIIFTransforms(model.transform));
    else if (!multiModel) transforms = settingsTransforms(ctx);
    else
      warnings.push(
        `Effective model placement unavailable for ${model.url}: exported without transforms`,
      );

    // A final translation becomes the target's PointSelector (applied after the transforms, so the
    // placement is the same). Like the IIIF 3D examples, a model that is only moved stays a plain
    // Model body, which viewers without SpecificResource support (e.g. Universal Viewer) can show.
    const last = transforms[transforms.length - 1];
    const position =
      last?.type === 'TranslateTransform'
        ? { x: last.x ?? 0, y: last.y ?? 0, z: last.z ?? 0 }
        : undefined;
    if (position) transforms = transforms.slice(0, -1);

    const annotationId =
      models.length > 1 ? `${sceneId}/anno/model/${index + 1}` : `${sceneId}/anno/model`;
    if (model.sourceId) ctx.exportedIds.set(model.sourceId, annotationId);
    return {
      id: annotationId,
      type: 'Annotation',
      motivation: ['painting'],
      ...(model.hidden ? { behavior: ['hidden'] } : {}),
      body: transforms.length
        ? { type: 'SpecificResource', source: modelResource, transform: transforms }
        : modelResource,
      target: placedIn(ctx, position, model.during),
    };
  });
};

/** Painting annotations of the Canvases, and the Canvases themselves (for the Manifest's items). */
const exportCanvases = (ctx: ExportContext) => {
  const painting: Annotation[] = [];
  const canvases: Resource[] = [];
  (ctx.input.canvases ?? []).forEach((item, index) => {
    const canvasId = item.canvas?.['id'];
    if (typeof canvasId !== 'string' || item.canvas?.['type'] !== 'Canvas') {
      ctx.warnings.push(`Canvas ${index + 1}: no Canvas with an id, skipped`);
      return;
    }
    if (!canvases.some(canvas => canvas.id === canvasId)) canvases.push(item.canvas as Resource);
    const source: Resource = { id: canvasId, type: 'Canvas' };
    const transforms = iiifTransforms(item.transforms);
    let target: Annotation['target'] = ctx.sceneRef;
    if (item.position) {
      target = placedAt(ctx, item.position);
    } else if (item.polygonZ) {
      ctx.warnings.push(`Canvas ${canvasId}: exported with the PolygonZSelector of an older draft`);
      target = {
        type: 'SpecificResource',
        source: ctx.sceneRef,
        selector: [{ type: 'PolygonZSelector', value: item.polygonZ }],
      };
    }
    painting.push({
      id: `${ctx.sceneId}/anno/canvas/${index + 1}`,
      type: 'Annotation',
      motivation: ['painting'],
      body: transforms.length
        ? { type: 'SpecificResource', source, transform: transforms }
        : source,
      target,
    });
  });
  return { painting, canvases };
};

const cameraBody = (item: ExportCamera, id: string) => {
  const orthographic = item.projection === 'orthographic';
  return {
    id,
    type: orthographic ? 'OrthographicCamera' : 'PerspectiveCamera',
    ...(item.labelMap
      ? { label: item.labelMap }
      : item.label !== undefined
        ? { label: { [NO_LANGUAGE]: [item.label] } }
        : {}),
    lookAt: pointSelector(round6Vec(item.target)),
    ...(orthographic && item.viewHeight !== undefined
      ? { viewHeight: round6(item.viewHeight) }
      : {}),
    ...(!orthographic && item.fieldOfView !== undefined ? { fieldOfView: item.fieldOfView } : {}),
    ...(item.near !== undefined ? { near: item.near } : {}),
    ...(item.far !== undefined ? { far: item.far } : {}),
  };
};

/**
 * The default camera: that of an imported scene (with the other cameras of its Choice), otherwise
 * Kompakkt's initial camera; none if the imported scene has none.
 */
const exportDefaultCamera = (ctx: ExportContext): Annotation | undefined => {
  const { input, baseId, sceneId, warnings } = ctx;
  if (input.camera) {
    const { camera } = input;
    const alternatives = input.cameraAlternatives ?? [];
    const position = round6Vec(camera.position);
    alternatives.forEach((alternative, index) => {
      const p = round6Vec(alternative.position);
      if (p.x !== position.x || p.y !== position.y || p.z !== position.z) {
        warnings.push(
          `Camera ${index + 2} of the Choice is exported at the position of the default camera`,
        );
      }
    });
    const defaultBody = cameraBody(camera, `${baseId}/camera/initial`);
    return {
      id: `${sceneId}/anno/camera`,
      type: 'Annotation',
      motivation: ['painting'],
      body: alternatives.length
        ? {
            id: `${baseId}/camera/choice`,
            type: 'Choice',
            items: [
              defaultBody,
              ...alternatives.map((alternative, index) =>
                cameraBody(alternative, `${baseId}/camera/choice/${index + 2}`),
              ),
            ],
          }
        : defaultBody,
      target: placedAt(ctx, position),
    };
  }
  const initial = ctx.settings.cameraPositionInitial;
  if (input.camera !== undefined || !initial) return undefined;
  const camera = cameraAnnotation(
    ctx,
    `${sceneId}/anno/camera`,
    `${baseId}/camera/initial`,
    initial.position,
    initial.target,
  );
  if (!camera) warnings.push('Initial camera: position or target missing or not finite, skipped');
  return camera;
};

const lightIntensity = (
  ctx: ExportContext,
  value: unknown,
  index: number,
): Quantity | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    ctx.warnings.push(`Light ${index + 1}: invalid intensity ignored`);
    return undefined;
  }
  const quantityValue = Math.min(1, Math.max(0, value));
  if (quantityValue !== value) ctx.warnings.push(`Light intensity ${value} clamped to 0..1`);
  return { type: 'Quantity', quantityValue, unit: 'relative' };
};

const IIIF_LIGHT_TYPES: Record<LightKind, string> = {
  ambient: 'AmbientLight',
  point: 'PointLight',
  spot: 'SpotLight',
  directional: 'DirectionalLight',
};

/** An imported scene's lights, as in the manifest. */
const exportImportedLights = (ctx: ExportContext): Annotation[] =>
  (ctx.input.lights ?? []).map((light, index) => {
    const type = IIIF_LIGHT_TYPES[light.kind];
    const intensity =
      light.intensity === undefined ? undefined : lightIntensity(ctx, light.intensity, index);
    const resource = {
      type,
      ...(light.label ? { label: light.label } : {}),
      ...(light.color ? { color: rgbToHex(light.color) } : {}),
      ...(intensity ? { intensity } : {}),
      ...(light.lookAt ? { lookAt: pointSelector(round6Vec(light.lookAt)) } : {}),
      ...(light.angle !== undefined ? { angle: light.angle } : {}),
    };
    const transforms = iiifTransforms(light.transforms);
    const annotationId = `${ctx.sceneId}/anno/light/${index + 1}`;
    if (light.sourceId) ctx.exportedIds.set(light.sourceId, annotationId);
    return {
      id: annotationId,
      type: 'Annotation',
      motivation: ['painting'],
      ...(light.hidden ? { behavior: ['hidden'] } : {}),
      body: transforms.length
        ? { type: 'SpecificResource', source: resource, transform: transforms }
        : resource,
      target: placedIn(
        ctx,
        type !== 'AmbientLight' && light.position ? round6Vec(light.position) : undefined,
        light.during,
      ),
    };
  });

const IIIF_AUDIO_TYPES: Record<AudioKind, string> = {
  ambient: 'AmbientAudio',
  point: 'PointAudio',
  spot: 'SpotAudio',
};

/**
 * An imported scene's audio emitters, as in the manifest: AmbientAudio targets the Scene,
 * PointAudio and SpotAudio a point of it.
 */
const exportAudio = (ctx: ExportContext): Annotation[] =>
  (ctx.input.audio ?? []).map((audio, index) => {
    const annotationId = `${ctx.sceneId}/anno/audio/${index + 1}`;
    if (audio.sourceId) ctx.exportedIds.set(audio.sourceId, annotationId);
    const { id, format, duration, label } = audio.source;
    const volume =
      audio.volume !== undefined && Number.isFinite(audio.volume)
        ? Math.min(1, Math.max(0, audio.volume))
        : undefined;
    const resource = {
      id: `${annotationId}/emitter`,
      type: IIIF_AUDIO_TYPES[audio.kind],
      ...(audio.label ? { label: audio.label } : {}),
      source: {
        id,
        type: 'Audio',
        ...(format ? { format } : {}),
        ...(duration !== undefined ? { duration } : {}),
        ...(label ? { label } : {}),
      },
      ...(volume !== undefined
        ? {
            volume: {
              type: 'Quantity',
              quantityValue: volume,
              unit: 'relative',
            } satisfies Quantity,
          }
        : {}),
      ...(audio.kind === 'spot' && audio.angle !== undefined ? { angle: audio.angle } : {}),
      ...(audio.kind === 'spot' && audio.lookAt
        ? { lookAt: pointSelector(round6Vec(audio.lookAt)) }
        : {}),
    };
    const transforms = iiifTransforms(audio.transforms);
    return {
      id: annotationId,
      type: 'Annotation',
      motivation: ['painting'],
      ...(audio.hidden ? { behavior: ['hidden'] } : {}),
      ...(audio.timeMode ? { timeMode: audio.timeMode } : {}),
      body: transforms.length
        ? { type: 'SpecificResource', source: resource, transform: transforms }
        : resource,
      target: placedIn(
        ctx,
        audio.kind !== 'ambient' && audio.position ? round6Vec(audio.position) : undefined,
        audio.during,
      ),
    };
  });

/** Kompakkt's lights (settings), numbered after the imported ones. */
const exportSettingsLights = (ctx: ExportContext): Annotation[] => {
  const importedLightCount = ctx.input.lights?.length ?? 0;
  const painting: Annotation[] = [];
  (ctx.settings.lights ?? []).forEach((light, settingsIndex) => {
    const index = importedLightCount + settingsIndex;
    const type = LIGHT_TYPES[light.type];
    if (!type) {
      ctx.warnings.push(`Light type ${light.type} is not exported`);
      return;
    }
    const intensity = lightIntensity(ctx, light.intensity, index);
    const position = round6Vec(pointToIIIF(toVec3(light.position)));
    // Directional and Spot lights shine along their rotation; IIIF expresses that with `lookAt`
    // (a point one unit ahead of the light). Kompakkt's Ambient light is a hemispheric light,
    // which IIIF cannot express: it is exported as AmbientLight without direction.
    const directed = type === 'DirectionalLight' || type === 'SpotLight';
    const direction = directed ? kompakktLightDirection(light.rotation) : undefined;
    // Kompakkt stores Babylon's full cone angle in radians; IIIF's angle is the half angle in degrees.
    const angle =
      type === 'SpotLight' && typeof light.angle === 'number' && Number.isFinite(light.angle)
        ? round6((light.angle / 2) * RAD_TO_DEG)
        : undefined;
    painting.push({
      id: `${ctx.sceneId}/anno/light/${index + 1}`,
      type: 'Annotation',
      motivation: ['painting'],
      body: {
        type,
        ...(light.color ? { color: rgbToHex(light.color) } : {}),
        ...(intensity ? { intensity } : {}),
        ...(direction
          ? {
              lookAt: pointSelector(
                round6Vec({
                  x: position.x + direction.x,
                  y: position.y + direction.y,
                  z: position.z + direction.z,
                }),
              ),
            }
          : {}),
        ...(angle !== undefined ? { angle } : {}),
      },
      target: type === 'AmbientLight' ? ctx.sceneRef : placedAt(ctx, position),
    });
  });
  return painting;
};

const rankOf = (a: IAnnotation) =>
  typeof a.ranking === 'number' && Number.isFinite(a.ranking) ? a.ranking : Number.MAX_SAFE_INTEGER;

/** Characters of an id that can stay in a URL path segment as they are */
const isPlainKey = (value: string) => /^[A-Za-z0-9._~-]+$/.test(value);

/**
 * Keys of comments in the exported ids. A plain id (e.g. a Kompakkt ObjectId) is kept; an id that
 * is itself a URL (an imported IIIF comment) becomes the comment's position (1, 2, …), so
 * exported ids stay short and readable. Duplicates get a suffix.
 */
const commentKeys = (warnings: string[]) => {
  const usedKeys = new Set<string>();
  return (raw: unknown, index: number, position: number): string => {
    const missing = raw === undefined || raw === null || String(raw) === '';
    const base = missing ? `n${index}` : isPlainKey(String(raw)) ? String(raw) : String(position);
    if (missing) warnings.push(`Annotation at position ${index}: missing id, using ${base}`);
    let key = base;
    for (let n = 2; usedKeys.has(key); n++) key = `${base}-${n}`;
    if (key !== base && !missing) warnings.push(`Annotation ${base}: duplicate id, using ${key}`);
    usedKeys.add(key);
    return key;
  };
};

/**
 * Commenting annotations in ranking order, the hidden camera of each comment (painting) and the
 * activating annotations: one per comment camera (form of the IIIF 3D examples: viewers that do
 * not follow `scope` show the comment's camera when the comment is activated), then the imported
 * show/hide steps.
 */
const exportComments = (ctx: ExportContext) => {
  const { input, baseId, sceneId, warnings } = ctx;
  const uniqueKey = commentKeys(warnings);
  const cameras: Annotation[] = [];
  const comments: Annotation[] = [];
  const activations: Annotation[] = [];
  [...input.annotations]
    .map((annotation, index) => ({ annotation, index }))
    .sort((a, b) => rankOf(a.annotation) - rankOf(b.annotation) || a.index - b.index)
    .forEach(({ annotation, index }, position) => {
      const rawId = annotation._id;
      const label0 =
        rawId === undefined || rawId === null || String(rawId) === '' ? `n${index}` : String(rawId);
      const referencePoint = annotation.target?.selector?.referencePoint;
      if (referencePoint === undefined || referencePoint === null) {
        warnings.push(`Annotation ${label0}: no reference point, skipped`);
        return;
      }
      const key = uniqueKey(rawId, index, position + 1);
      const commentId = `${sceneId}/comment/${key}`;
      if (rawId !== undefined && rawId !== null) ctx.exportedIds.set(String(rawId), commentId);
      const content = annotation.body?.content;
      const title = content?.title ?? '';
      const description = content?.description;
      const perspective = content?.relatedPerspective;
      let scope: Reference[] | undefined;
      if (perspective?.position && perspective?.target) {
        const camera = cameraAnnotation(
          ctx,
          `${sceneId}/comment-camera/${key}`,
          `${baseId}/camera/comment/${key}`,
          perspective.position,
          perspective.target,
          { behavior: ['hidden'] },
        );
        if (camera) {
          cameras.push(camera);
          // As in the IIIF 3D examples (and as Voyager expects): scope references the camera's
          // painting annotation, not the camera resource.
          scope = [{ id: camera.id, type: 'Annotation' }];
          activations.push({
            id: `${sceneId}/activating/${key}`,
            type: 'Annotation',
            motivation: ['activating'],
            target: { id: commentId, type: 'Annotation' },
            body: {
              type: 'SpecificResource',
              source: { id: camera.id, type: 'Annotation' },
              action: ['show', 'enable', 'select'],
            },
          });
        } else {
          warnings.push(
            `Annotation ${label0}: camera position or target missing or not finite, exported without a camera`,
          );
        }
      } else {
        warnings.push(`Annotation ${label0}: no camera perspective, exported without a camera`);
      }
      // Imported show/hide steps: one activating annotation per step (a single body, as the
      // 4.0 schema requires), after the comment's camera activation.
      const steps =
        rawId === undefined || rawId === null
          ? []
          : (input.commentActivations?.[String(rawId)] ?? []);
      steps.forEach((step, stepIndex) => {
        const sourceId = ctx.exportedIds.get(step.sourceId);
        if (!sourceId) {
          warnings.push(
            `Annotation ${label0}: activation of unknown resource ${step.sourceId} skipped`,
          );
          return;
        }
        activations.push({
          id: `${sceneId}/activating/${key}/step/${stepIndex + 1}`,
          type: 'Annotation',
          motivation: ['activating'],
          target: { id: commentId, type: 'Annotation' },
          body: {
            type: 'SpecificResource',
            source: { id: sourceId, type: 'Annotation' },
            action: step.actions,
          },
        });
      });
      const source =
        rawId === undefined || rawId === null ? undefined : input.commentSources?.[String(rawId)];
      const unchanged =
        !!source?.bodies.length &&
        source.title === title &&
        source.description === (description ?? '');
      const point = pointToIIIF(toVec3(referencePoint));
      const anchorId =
        source?.anchor && samePoint(source.anchor.point, point)
          ? ctx.exportedIds.get(source.anchor.sourceId)
          : undefined;
      if (anchorId && (source?.time !== undefined || source?.during)) {
        const when = source.during ? formatTimeFragment(source.during) : `t=${source.time}`;
        warnings.push(
          `Comment ${label0} is anchored on an annotation; its time (${when}) cannot be exported`,
        );
      }
      comments.push({
        id: commentId,
        type: 'Annotation',
        motivation: ['commenting'],
        body: unchanged
          ? sourceBody(source!.bodies)
          : {
              type: 'TextualBody',
              value: description || title,
              format: 'text/markdown',
              label: { [NO_LANGUAGE]: [title] },
            },
        target: anchorId
          ? { id: anchorId, type: 'Annotation' }
          : placedIn(ctx, point, source?.during, source?.time),
        ...(scope ? { scope } : {}),
      });
    });
  return { cameras, comments, activations };
};

/** Points closer than this (in Scene units) count as the same, e.g. an unmoved comment. */
const POINT_TOLERANCE = 1e-6;
const samePoint = (a: Vec3, b: Vec3) =>
  Math.abs(a.x - b.x) <= POINT_TOLERANCE &&
  Math.abs(a.y - b.y) <= POINT_TOLERANCE &&
  Math.abs(a.z - b.z) <= POINT_TOLERANCE;

/**
 * Interactive activating annotations, as in the specification's light switch: one per interaction,
 * targeting its models and comments, with a List of steps (SpecificResources with `action` and, for
 * animations, an AnimationSelector) as body. Steps and targets on resources that were not exported
 * are skipped with a warning. Run after the models, lights and comments got their ids.
 */
const exportInteractions = (ctx: ExportContext): Annotation[] => {
  const interactions = ctx.input.interactions ?? [];
  // Ids first: interactions enable and disable each other (and themselves).
  interactions.forEach((interaction, index) =>
    ctx.exportedIds.set(interaction.sourceId, `${ctx.sceneId}/interaction/${index + 1}`),
  );
  return interactions.flatMap(interaction => {
    const id = ctx.exportedIds.get(interaction.sourceId)!;
    const exported = (sourceId: string, what: string) => {
      const exportedId = ctx.exportedIds.get(sourceId);
      if (!exportedId) {
        ctx.warnings.push(
          `Interaction ${interaction.sourceId}: ${what} ${sourceId} was not exported, skipped`,
        );
      }
      return exportedId;
    };
    const targets = interaction.targets
      .map(target => exported(target, 'target'))
      .filter((target): target is string => target !== undefined);
    const at = ctx.input.duration ? interaction.at : undefined;
    if (!targets.length && !at) {
      ctx.warnings.push(`Interaction ${interaction.sourceId}: no exported target, skipped`);
      return [];
    }
    const items = interaction.steps.flatMap((step, index) => {
      const source = exported(step.sourceId, 'step on');
      if (!source) return [];
      return [
        {
          id: `${id}/body/${index + 1}`,
          type: 'SpecificResource' as const,
          source: { id: source, type: 'Annotation' },
          ...(step.animation
            ? {
                selector: [
                  {
                    type: 'AnimationSelector',
                    value: step.animation.name,
                    ...(step.animation.speed !== undefined ? { speed: step.animation.speed } : {}),
                  },
                ],
              }
            : {}),
          action: step.actions,
        },
      ];
    });
    const targetRefs: Reference[] = [
      ...targets.map(target => ({ id: target, type: 'Annotation' })),
      ...(at ? [{ id: `${ctx.sceneId}#${formatTimeFragment(at)}`, type: 'Scene' }] : []),
    ];
    const annotation: Annotation = {
      id,
      type: 'Annotation',
      motivation: ['activating'],
      ...(interaction.disabled ? { behavior: ['disabled'] } : {}),
      target: targetRefs.length === 1 ? targetRefs[0] : targetRefs,
      body: { id: `${id}/body`, type: 'List', items },
    };
    return [annotation];
  });
};

export const exportManifest = (input: ManifestExportInput): ManifestExportResult => {
  const { settings, baseId, manifestId } = input;
  const sceneId = `${baseId}/scene/1`;
  const ctx: ExportContext = {
    input,
    settings,
    baseId,
    sceneId,
    sceneRef: { id: sceneId, type: 'Scene' },
    warnings: [],
    exportedIds: new Map(),
  };
  for (const id of [manifestId, baseId]) {
    if (!isHttpUrl(id)) ctx.warnings.push(`IDs must be HTTP(S) URIs: ${id}`);
  }

  // In this order: models and lights get their ids before activations refer to them.
  const models = exportModels(ctx);
  const canvases = exportCanvases(ctx);
  const camera = exportDefaultCamera(ctx);
  const importedLights = exportImportedLights(ctx);
  const settingsLights = exportSettingsLights(ctx);
  const audio = exportAudio(ctx);
  const { cameras, comments, activations } = exportComments(ctx);
  const interactions = exportInteractions(ctx);
  const painting = [
    ...models,
    ...canvases.painting,
    ...(camera ? [camera] : []),
    ...importedLights,
    ...settingsLights,
    ...audio,
    ...cameras,
  ];

  // The 4.0 schema requires an id on every SpecificResource (as in the IIIF 3D examples).
  [...painting, ...comments, ...activations, ...interactions].forEach(withSpecificResourceIds);

  const label = { [NO_LANGUAGE]: [input.entityName] };
  const scene: Scene = {
    id: sceneId,
    type: 'Scene',
    label: input.labels?.scene ?? input.labels?.manifest ?? label,
    items: [{ id: `${sceneId}/page/1`, type: 'AnnotationPage', items: painting }],
  };
  if (settings.background?.color) scene.backgroundColor = rgbToHex(settings.background.color);
  if (input.duration) scene.duration = input.duration;
  if (comments.length || interactions.length) {
    scene.annotations = [
      {
        id: `${sceneId}/comments`,
        type: 'AnnotationPage',
        items: [...comments, ...activations, ...interactions],
      },
    ];
  }

  return {
    manifest: {
      '@context': PRESENTATION_4_CONTEXT,
      'id': manifestId,
      'type': 'Manifest',
      'label': input.labels?.manifest ?? label,
      ...input.descriptive,
      'items': [scene, ...canvases.canvases],
    },
    warnings: ctx.warnings,
  };
};
