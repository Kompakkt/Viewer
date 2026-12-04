import { hexToRgb } from './color';
import { canvasCorners } from './canvas-placement';
import { labelInLanguage, pickByLanguage, toLanguageMap } from './language';
import { pickDescriptive } from './metadata';
import { wktAnchorPoint } from './wkt';
import type { Vec3 } from './coordinates';
import type {
  IIIFCameraItem,
  IIIFComment,
  IIIFTextBody,
  IIIFSceneModel,
  IIIFTransform,
  LightKind,
} from './model';

export class IIIFParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IIIFParseError';
  }
}

type Json = Record<string, any>;

const asArray = <T>(value: T | T[] | undefined | null): T[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];

/** Number or IIIF Value ({ type: "Value", value }). */
const toNumber = (value: unknown): number | undefined => {
  const raw =
    typeof value === 'object' && value !== null
      ? ((value as Json)['quantityValue'] ?? (value as Json)['value'])
      : value;
  if (raw === undefined || raw === null) return undefined;
  const parsed = Number(raw);
  return Number.isNaN(parsed) ? undefined : parsed;
};

const pointFromSelector = (selector: unknown): Vec3 | undefined => {
  const s = selector as Json | undefined;
  if (s?.['type'] !== 'PointSelector') return undefined;
  if (s['x'] === undefined && s['y'] === undefined && s['z'] === undefined) return undefined;
  return { x: Number(s['x'] ?? 0), y: Number(s['y'] ?? 0), z: Number(s['z'] ?? 0) };
};

const targetSelectors = (annotation: Json): Json[] =>
  asArray<Json>(annotation['target']).flatMap(target => asArray<Json>(target?.['selector']));

const targetPoint = (annotation: Json): Vec3 | undefined =>
  targetSelectors(annotation)
    .map(pointFromSelector)
    .find((point): point is Vec3 => point !== undefined);

const TRANSFORM_KINDS: Record<string, IIIFTransform['kind']> = {
  scaletransform: 'scale',
  rotatetransform: 'rotate',
  translatetransform: 'translate',
};

const parseTransforms = (list: unknown): IIIFTransform[] =>
  asArray<Json>(list as Json | Json[]).flatMap((transform): IIIFTransform[] => {
    const kind = TRANSFORM_KINDS[String(transform?.['type'] ?? '').toLowerCase()];
    if (!kind) return [];
    const fallback = kind === 'scale' ? 1 : 0;
    return [
      {
        kind,
        value: {
          x: Number(transform['x'] ?? fallback),
          y: Number(transform['y'] ?? fallback),
          z: Number(transform['z'] ?? fallback),
        },
      },
    ];
  });

/** Unwraps SpecificResource bodies: returns source, transforms and type (lowercase). */
const unwrapBody = (body: Json) => {
  if (body?.['type'] === 'SpecificResource') {
    const source: Json = asArray<Json>(body['source'])[0] ?? {};
    return {
      source,
      transforms: parseTransforms(body['transform'] ?? source['transform']),
      type: String(source['type'] ?? '').toLowerCase(),
    };
  }
  return {
    source: body ?? {},
    transforms: parseTransforms(body?.['transform']),
    type: String(body?.['type'] ?? '').toLowerCase(),
  };
};

const parseLookAt = (lookAt: unknown): { lookAtAnnotationId?: string; lookAtPoint?: Vec3 } => {
  const l = lookAt as Json | undefined;
  if (!l) return {};
  const point = pointFromSelector(l);
  if (point) return { lookAtPoint: point };
  return typeof l['id'] === 'string' ? { lookAtAnnotationId: l['id'] } : {};
};

const isComment = (annotation: Json) =>
  asArray(annotation['motivation']).includes('commenting') ||
  annotation['bodyValue'] !== undefined ||
  asArray<Json>(annotation['body']).some(body => body?.['type'] === 'TextualBody');

const SHAPE_SELECTOR_TYPES = ['WktSelector', 'PolygonZSelector'];

/** First shape selector (WKT with Z coordinates) of the target, reduced to the centre of its vertices. */
const targetShapeAnchor = (annotation: Json): { type: string; point: Vec3 } | undefined => {
  for (const selector of targetSelectors(annotation)) {
    if (!SHAPE_SELECTOR_TYPES.includes(selector?.['type'])) continue;
    const point =
      typeof selector['value'] === 'string' ? wktAnchorPoint(selector['value']) : undefined;
    if (point) return { type: selector['type'], point };
  }
  return undefined;
};

/** TextualBodies of a comment, including the alternatives of a Choice (e.g. one per language). */
const textualBodies = (annotation: Json): IIIFTextBody[] =>
  asArray<Json>(annotation['body'])
    .flatMap(body => (body?.['type'] === 'Choice' ? asArray<Json>(body['items']) : [body]))
    .filter(body => body?.['type'] === 'TextualBody' && body['value'] !== undefined)
    .map(body => ({
      value: String(body['value']),
      ...(asArray<string>(body['language']).length
        ? { language: asArray<string>(body['language']).map(String) }
        : {}),
      ...(typeof body['format'] === 'string' ? { format: body['format'] } : {}),
      ...(toLanguageMap(body['label']) ? { label: toLanguageMap(body['label']) } : {}),
    }));

const parseComment = (
  annotation: Json,
  id: string,
  warnings: string[],
  languages: string[] = [],
): IIIFComment | undefined => {
  let point = targetPoint(annotation);
  if (!point) {
    // Kompakkt anchors annotations at a point: fall back to the centre of a shape selector.
    const anchor = targetShapeAnchor(annotation);
    if (!anchor) {
      warnings.push(`Comment ${id} has no usable selector and was skipped`);
      return undefined;
    }
    warnings.push(`Comment ${id}: the ${anchor.type} shape is shown as a point at its centre`);
    point = anchor.point;
  }
  // Kompakkt comments have one language: the body in the best fitting language is shown.
  const bodies = textualBodies(annotation);
  const textual = pickByLanguage(bodies, body => body.language ?? [], languages);
  const value = textual?.value ?? String(annotation['bodyValue'] ?? '');
  const titleLabel = textual?.label ?? bodies.find(body => body.label)?.label;
  const title = labelInLanguage(titleLabel, languages) ?? value;
  return {
    annotationId: id,
    title,
    description: value === title ? '' : value,
    point,
    cameraAnnotationId: undefined,
    ...(bodies.length ? { bodies } : {}),
  };
};

/** Scope references of a comment: on the annotation itself and on each SpecificResource target. */
const scopeRefs = (annotation: Json): Array<Json | string> => [
  ...asArray<Json | string>(annotation['scope']),
  ...asArray<Json>(annotation['target']).flatMap(target =>
    asArray<Json | string>(target?.['scope']),
  ),
];

/**
 * Painting annotations embedded in a scope reference: either the reference is itself an
 * embedded painting annotation, or it is a content-state annotation whose target Scene
 * carries AnnotationPages (form used by the IIIF 3D demo manifests).
 */
const embeddedPaintingAnnotations = (ref: Json): Json[] => {
  if (ref?.['type'] !== 'Annotation') return [];
  if (ref['body'] !== undefined) return [ref];
  return asArray<Json>(ref['target']).flatMap(target =>
    asArray<Json>(target?.['items']).flatMap(page =>
      asArray<Json>(page?.['items']).filter(item => item?.['type'] === 'Annotation'),
    ),
  );
};

type ScopeRef = { id?: string; embedded?: IIIFCameraItem };

const isActivating = (annotation: Json) => asArray(annotation['motivation']).includes('activating');

const refId = (ref: unknown): string | undefined =>
  typeof ref === 'string'
    ? ref
    : typeof (ref as Json)?.['id'] === 'string'
      ? (ref as Json)['id']
      : undefined;

/**
 * The steps of an activating annotation, in order: the resource each body acts on (the source of a
 * SpecificResource body, or the body itself when it is a plain reference) and its `action` list.
 */
const activationSteps = (annotation: Json): Array<{ source: string; actions: string[] }> =>
  asArray<Json>(annotation['body']).flatMap(body => {
    const source = body?.['type'] === 'SpecificResource' ? refId(body['source']) : refId(body);
    if (source === undefined) return [];
    const actions = asArray<unknown>(body?.['action']).filter(
      (a): a is string => typeof a === 'string',
    );
    return [{ source, actions }];
  });

const findCamera = (cameras: IIIFCameraItem[], id?: string, resourceId?: string) =>
  cameras.find(
    c =>
      (id !== undefined && (c.annotationId === id || c.resourceId === id)) ||
      (resourceId !== undefined && c.resourceId === resourceId),
  );

const emptyModel = (): IIIFSceneModel => ({
  manifestId: '',
  label: '',
  sceneId: '',
  models: [],
  canvases: [],
  cameras: [],
  lights: [],
  comments: [],
  warnings: [],
});

const LIGHT_KINDS: Record<string, LightKind> = {
  ambientlight: 'ambient',
  directionallight: 'directional',
  pointlight: 'point',
  spotlight: 'spot',
};

const SUPPORTED_SELECTOR_TYPES = ['PointSelector', 'PolygonZSelector'];

/** The annotation's own id, if it has a usable one. */
const ownId = (annotation: Json): string | undefined =>
  typeof annotation?.['id'] === 'string' && annotation['id'] !== '' ? annotation['id'] : undefined;

/** What the parts of a painting annotation need: the annotation, where it paints, and the result. */
interface PaintingContext {
  annotation: Json;
  manifest: Json;
  model: IIIFSceneModel;
  id: string;
  languages: string[];
  /** PointSelector of the target */
  position?: Vec3;
  /** behavior: ["hidden"] on the annotation */
  hidden: boolean;
}

interface CameraOptions {
  annotationId: string;
  hidden: boolean;
  choiceGroup?: string;
}

type UnwrappedBody = ReturnType<typeof unwrapBody>;

const isCameraType = (type: string) =>
  type === 'perspectivecamera' || type === 'orthographiccamera';

/** A Choice: the first item is the default; alternative cameras become hidden, switchable cameras. */
const addChoice = (ctx: PaintingContext, { source }: UnwrappedBody) => {
  const { id, model } = ctx;
  const items = asArray<Json>(source['items']);
  if (!items.length) {
    model.warnings.push(`Annotation ${id}: empty Choice was skipped`);
    return;
  }
  const isCamera = (item: Json) => isCameraType(unwrapBody(item).type);
  const choiceGroup = items.filter(isCamera).length > 1 ? id : undefined;
  addBody(ctx, items[0], { annotationId: id, hidden: ctx.hidden, choiceGroup });
  items.slice(1).forEach((item, index) => {
    if (choiceGroup && isCamera(item)) {
      addBody(ctx, item, { annotationId: `${id}#choice-${index + 2}`, hidden: true, choiceGroup });
    } else {
      model.warnings.push(
        `Annotation ${id}: only the first item of the Choice is used, a "${unwrapBody(item).type}" alternative was ignored`,
      );
    }
  });
};

const addModel = (ctx: PaintingContext, { source, transforms }: UnwrappedBody) => {
  if (typeof source['id'] !== 'string') {
    ctx.model.warnings.push(`Annotation ${ctx.id}: Model without id was skipped`);
    return;
  }
  ctx.model.models.push({
    annotationId: ctx.id,
    ...(ctx.hidden ? { hidden: true } : {}),
    url: source['id'],
    format: typeof source['format'] === 'string' ? source['format'] : undefined,
    transforms,
    position: ctx.position,
  });
};

const addCamera = (
  ctx: PaintingContext,
  { source, transforms, type }: UnwrappedBody,
  rawBody: Json,
  options: CameraOptions,
) => {
  ctx.model.cameras.push({
    annotationId: options.annotationId,
    ...(options.choiceGroup ? { choiceGroup: options.choiceGroup } : {}),
    projection: type === 'perspectivecamera' ? 'perspective' : 'orthographic',
    label: labelInLanguage(source['label'], ctx.languages),
    ...(toLanguageMap(source['label']) ? { labelMap: toLanguageMap(source['label']) } : {}),
    position: ctx.position,
    transforms,
    resourceId: typeof source['id'] === 'string' ? source['id'] : undefined,
    fieldOfView: toNumber(source['fieldOfView']),
    near: toNumber(source['near']),
    far: toNumber(source['far']),
    viewHeight: toNumber(source['viewHeight']),
    hidden: options.hidden,
    ...parseLookAt(source['lookAt'] ?? rawBody['lookAt']),
  });
};

const addLight = (
  ctx: PaintingContext,
  { source, transforms, type }: UnwrappedBody,
  rawBody: Json,
) => {
  ctx.model.lights.push({
    annotationId: ctx.id,
    ...(ctx.hidden ? { hidden: true } : {}),
    kind: LIGHT_KINDS[type],
    ...(toLanguageMap(source['label']) ? { labelMap: toLanguageMap(source['label']) } : {}),
    color: typeof source['color'] === 'string' ? hexToRgb(source['color']) : undefined,
    intensity: toNumber(source['intensity'] ?? rawBody['intensity']),
    angle: toNumber(source['angle']),
    position: ctx.position,
    transforms,
    ...parseLookAt(source['lookAt'] ?? rawBody['lookAt']),
  });
};

/** A Canvas of the Manifest painted into the Scene: at a point (with its size), or by PolygonZ. */
const addCanvas = (ctx: PaintingContext, { source, transforms }: UnwrappedBody) => {
  const { id, model } = ctx;
  const canvas = asArray<Json>(ctx.manifest['items']).find(
    item => item?.['type'] === 'Canvas' && item?.['id'] === source['id'],
  );
  if (!canvas) {
    model.warnings.push(`Annotation ${id}: Canvas not found in the Manifest`);
    return;
  }
  const polygon = targetSelectors(ctx.annotation).find(s => s?.['type'] === 'PolygonZSelector');
  if (typeof polygon?.['value'] === 'string') {
    model.canvases.push({ annotationId: id, canvas, polygonZ: polygon['value'] });
    return;
  }
  const width = toNumber(canvas['width']);
  const height = toNumber(canvas['height']);
  if (!width || !height || width <= 0 || height <= 0) {
    model.warnings.push(`Annotation ${id}: Canvas has no usable width and height`);
    return;
  }
  model.canvases.push({
    annotationId: id,
    canvas,
    corners: canvasCorners(width, height, transforms, ctx.position),
    transforms,
    position: ctx.position,
  });
};

/** One body of a painting annotation, by its type. */
function addBody(
  ctx: PaintingContext,
  rawBody: Json,
  cameraOptions: CameraOptions = { annotationId: ctx.id, hidden: ctx.hidden },
) {
  const body = unwrapBody(rawBody);
  const { type } = body;
  if (type === 'choice') addChoice(ctx, body);
  else if (type === 'model') addModel(ctx, body);
  else if (isCameraType(type)) addCamera(ctx, body, rawBody, cameraOptions);
  else if (LIGHT_KINDS[type]) addLight(ctx, body, rawBody);
  else if (type === 'canvas') addCanvas(ctx, body);
  else if (type === 'scene')
    ctx.model.warnings.push(`Annotation ${ctx.id}: nested Scenes are not supported`);
  else ctx.model.warnings.push(`Annotation ${ctx.id}: Unsupported body type "${type}"`);
}

const parsePainting = (
  annotation: Json,
  manifest: Json,
  model: IIIFSceneModel,
  id: string = ownId(annotation) ?? 'unknown',
  languages: string[] = [],
) => {
  const ctx: PaintingContext = {
    annotation,
    manifest,
    model,
    id,
    languages,
    position: targetPoint(annotation),
    hidden: asArray(annotation['behavior']).includes('hidden'),
  };
  asArray<Json>(annotation['body']).forEach(rawBody => addBody(ctx, rawBody));
};

export interface ParseOptions {
  /** Preferred languages (BCP 47 tags, best first) for labels and multilingual comments */
  languages?: string[];
}

/** A comment and the camera references of its scope, resolved after all pages are parsed. */
interface PendingScope {
  comment: IIIFComment;
  refs: ScopeRef[];
}

interface Activation {
  id: string;
  targets: string[];
  steps: Array<{ source: string; actions: string[] }>;
}

/** The Manifest (from JSON text or an object) and its Scenes; throws if it is no usable Manifest. */
const readManifest = (input: unknown) => {
  let json: unknown = input;
  if (typeof input === 'string') {
    try {
      json = JSON.parse(input);
    } catch {
      throw new IIIFParseError('Invalid JSON');
    }
  }
  const manifest = json as Json;
  if (!manifest || typeof manifest !== 'object' || manifest['type'] !== 'Manifest') {
    throw new IIIFParseError('Not a IIIF Manifest');
  }
  const scenes = asArray<Json>(manifest['items']).filter(item => item?.['type'] === 'Scene');
  if (!scenes[0]) throw new IIIFParseError('No Scene found in IIIF Manifest');
  return { manifest, scenes };
};

/** The model with the Manifest's and Scene's own properties, before any annotation is parsed. */
const sceneModel = (manifest: Json, scene: Json, languages: string[]): IIIFSceneModel => ({
  manifestId: String(manifest['id'] ?? ''),
  label:
    labelInLanguage(manifest['label'], languages) ??
    labelInLanguage(scene['label'], languages) ??
    'IIIF Manifest',
  ...(toLanguageMap(manifest['label']) ? { labelMap: toLanguageMap(manifest['label']) } : {}),
  ...(toLanguageMap(scene['label']) ? { sceneLabelMap: toLanguageMap(scene['label']) } : {}),
  ...(Object.keys(pickDescriptive(manifest)).length
    ? { descriptive: pickDescriptive(manifest) }
    : {}),
  sceneId: String(scene['id'] ?? ''),
  backgroundColor:
    typeof scene['backgroundColor'] === 'string' ? hexToRgb(scene['backgroundColor']) : undefined,
  models: [],
  canvases: [],
  cameras: [],
  lights: [],
  comments: [],
  warnings: [],
});

/** Warns about `exclude` and about target selectors the viewer does not support. */
const warnUnsupportedTargets = (annotation: Json, id: string, warnings: string[]) => {
  if (asArray(annotation['exclude']).length) {
    warnings.push(`Annotation ${id}: "exclude" is not supported and was ignored`);
  }
  // Comments also accept WKT shapes (anchored at their centre, see parseComment).
  const supportedSelectors = isComment(annotation)
    ? [...SUPPORTED_SELECTOR_TYPES, ...SHAPE_SELECTOR_TYPES]
    : SUPPORTED_SELECTOR_TYPES;
  for (const selector of targetSelectors(annotation)) {
    if (!supportedSelectors.includes(selector?.['type'])) {
      warnings.push(
        `Annotation ${id}: Unsupported selector type "${selector?.['type']}" was ignored`,
      );
    }
  }
};

/**
 * Camera references of a comment's scope: an id, or a camera embedded in the scope (whose other
 * resources are ignored).
 */
const commentScopeRefs = (
  annotation: Json,
  comment: IIIFComment,
  manifest: Json,
  model: IIIFSceneModel,
  languages: string[],
): ScopeRef[] => {
  const refs: ScopeRef[] = [];
  for (const entry of scopeRefs(annotation)) {
    const ref = typeof entry === 'string' ? { id: entry } : entry;
    const embedded = embeddedPaintingAnnotations(ref);
    if (embedded.length) {
      const scratch = emptyModel();
      embedded.forEach((painting, index) =>
        parsePainting(
          painting,
          manifest,
          scratch,
          ownId(painting) ?? `${comment.annotationId}#scope-${index + 1}`,
          languages,
        ),
      );
      if (scratch.models.length || scratch.lights.length || scratch.canvases.length) {
        model.warnings.push(
          `Comment ${comment.annotationId}: scope contains a non-camera resource that was ignored`,
        );
      }
      refs.push({ embedded: scratch.cameras[0] });
    } else if (typeof ref?.['id'] === 'string') {
      refs.push({ id: ref['id'] });
    } else {
      model.warnings.push(`Comment ${comment.annotationId}: unusable scope entry ignored`);
    }
  }
  return refs;
};

/**
 * Activating annotations act on resources when a comment (their target) is activated. A step on
 * a camera links the camera to the comment (appended after the comment's own scope references, so
 * an explicit scope wins); a step on a model or light shows or hides it.
 */
const applyActivations = (
  model: IIIFSceneModel,
  activations: Activation[],
  pendingScopes: PendingScope[],
) => {
  const isModelOrLight = (id: string) =>
    model.models.some(m => m.annotationId === id) || model.lights.some(l => l.annotationId === id);
  const warnIgnored = (activation: Activation, source: string, ignored: string[]) => {
    if (ignored.length) {
      model.warnings.push(
        `Activating annotation ${activation.id}: action(s) ${ignored.join(', ')} on ${source} are not supported`,
      );
    }
  };
  for (const activation of activations) {
    const pending = pendingScopes.filter(p => activation.targets.includes(p.comment.annotationId));
    if (!pending.length) {
      model.warnings.push(`Activating annotation ${activation.id} does not target a known comment`);
      continue;
    }
    for (const step of activation.steps) {
      if (isModelOrLight(step.source)) {
        const actions = step.actions.filter(
          (a): a is 'show' | 'hide' => a === 'show' || a === 'hide',
        );
        warnIgnored(
          activation,
          step.source,
          step.actions.filter(a => a !== 'show' && a !== 'hide'),
        );
        if (!actions.length) continue;
        for (const p of pending) {
          (p.comment.activationSteps ??= []).push({ annotationId: step.source, actions });
        }
      } else {
        // A camera (or an unknown resource, reported when the scope is resolved).
        warnIgnored(
          activation,
          step.source,
          step.actions.filter(a => !['show', 'enable', 'select'].includes(a)),
        );
        pending.forEach(p => p.refs.push({ id: step.source }));
      }
    }
  }
};

/**
 * The camera of each comment: the first scope reference that names a known (or embedded) camera.
 * Resolved after all pages are parsed, so a camera may appear after the comment referencing it.
 */
const resolveCommentCameras = (model: IIIFSceneModel, pendingScopes: PendingScope[]) => {
  for (const { comment, refs } of pendingScopes) {
    const resolved: IIIFCameraItem[] = [];
    for (const ref of refs) {
      const camera = findCamera(
        model.cameras,
        ref.id ?? ref.embedded?.annotationId,
        ref.embedded?.resourceId,
      );
      const found = camera ?? ref.embedded;
      if (found) resolved.push(found);
    }
    const chosen = resolved[0];
    if (chosen) {
      // Embedded cameras are only added when no camera with the same id exists yet
      if (!model.cameras.some(c => c.annotationId === chosen.annotationId)) {
        model.cameras.push({ ...chosen, hidden: true });
      }
      comment.cameraAnnotationId = chosen.annotationId;
      if (new Set(resolved.map(c => c.annotationId)).size > 1) {
        model.warnings.push(
          `Comment ${comment.annotationId}: multiple scope references, using ${chosen.annotationId}`,
        );
      }
    } else if (refs.length) {
      model.warnings.push(
        `Comment ${comment.annotationId}: scope does not reference a known camera`,
      );
    }
  }
};

export const parseManifest = (input: unknown, options: ParseOptions = {}): IIIFSceneModel => {
  const languages = options.languages ?? [];
  const { manifest, scenes } = readManifest(input);
  const scene = scenes[0];
  const model = sceneModel(manifest, scene, languages);
  if (scenes.length > 1) {
    model.warnings.push(`Manifest has ${scenes.length} Scenes, only the first one is loaded`);
  }

  const pages = [
    ...asArray<Json>(scene['items']),
    ...asArray<Json>(scene['annotations']),
    ...asArray<Json>(manifest['annotations']),
  ];
  const pendingScopes: PendingScope[] = [];
  const activations: Activation[] = [];
  let annotationCount = 0;

  for (const page of pages) {
    if (page?.['type'] !== 'AnnotationPage') continue;
    if (!Array.isArray(page['items'])) {
      model.warnings.push(`External AnnotationPage ${page['id']} was not loaded`);
      continue;
    }
    for (const annotation of page['items'] as Json[]) {
      if (annotation?.['type'] !== 'Annotation') continue;
      annotationCount++;
      let id = ownId(annotation);
      if (id === undefined) {
        // Stable per document position, so comments, cameras and models stay distinct.
        id = `${model.sceneId}#annotation-${annotationCount}`;
        model.warnings.push(`Annotation has no id, using ${id}`);
      }
      warnUnsupportedTargets(annotation, id, model.warnings);
      if (isActivating(annotation)) {
        activations.push({
          id,
          targets: asArray(annotation['target'])
            .map(refId)
            .filter((t): t is string => t !== undefined),
          steps: activationSteps(annotation),
        });
      } else if (isComment(annotation)) {
        const comment = parseComment(annotation, id, model.warnings, languages);
        if (comment) {
          model.comments.push(comment);
          const refs = commentScopeRefs(annotation, comment, manifest, model, languages);
          pendingScopes.push({ comment, refs });
        }
      } else {
        parsePainting(annotation, manifest, model, id, languages);
      }
    }
  }

  applyActivations(model, activations, pendingScopes);
  resolveCommentCameras(model, pendingScopes);
  return model;
};
