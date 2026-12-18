import { Service, inject, signal } from '@angular/core';
import {
  AbstractMesh,
  AnimationGroup,
  Camera,
  Color3,
  DirectionalLight,
  HemisphericLight,
  Mesh,
  PBRMaterial,
  PointLight,
  PointerEventTypes,
  Ray,
  SpotLight,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { IAnnotation, IEntitySettings } from '@kompakkt/common';
import { minimalSettings } from '../../assets/settings/settings';
import { AudioEngineService } from '../services/audio/audio-engine.service';
import { BabylonService } from '../services/babylon/babylon.service';
import type { RGB } from './color';
import { hexToRgb } from './color';
import { commentToAnnotation, perspectiveAlongNormal, perspectiveFromCamera } from './comments';
import { pointToBabylon, pointToIIIF, type Vec3 } from './coordinates';
import { createAudioEmitter, type AudioEmitter } from './audio-emitters';
import type { ExportAudio, ExportCamera, ExportLight } from './exporter';
import {
  createInteractionRunner,
  type InteractionEffects,
  type InteractionRunner,
} from './interactions';
import type {
  IIIFAudioItem,
  IIIFCameraItem,
  IIIFCanvasItem,
  IIIFLightItem,
  IIIFModelItem,
  IIIFSceneModel,
  IIIFTimeRange,
  IIIFTransform,
} from './model';
import { composeIIIFTransforms, rotateDirection } from './placement';
import {
  buildTimeline,
  createTimelinePlayback,
  type ResolvedPlay,
  type TimelinePlayback,
} from './timeline';

export interface IIIFBuildResult {
  meshes: AbstractMesh[];
  annotations: IAnnotation[];
  entitySettings: IEntitySettings;
  hasExplicitLights: boolean;
  hasExplicitCamera: boolean;
  /** applies the manifest's default camera or positions the camera automatically */
  applyCamera: () => void;
  /** Cameras of the default camera's Choice (empty without a Choice); the first is the default. */
  cameraChoices: IIIFCameraChoice[];
  /** Loaded models with their meshes, in manifest order (used by the IIIF export). */
  models: IIIFLoadedModel[];
  /** The manifest's default camera as displayed (for the IIIF export); undefined without one. */
  describeCamera?: () => ExportCamera;
  /** The other cameras of the default camera's Choice, as displayed (for the IIIF export) */
  describeCameraAlternatives: () => ExportCamera[];
  /**
   * Applies the show/hide steps of the activating annotations that target this comment and runs
   * the enabled interactions it triggers
   */
  activateComment: (commentAnnotationId: string) => void;
  /** The manifest's lights (for the IIIF export), with lookAt annotations resolved to points */
  describeLights: () => ExportLight[];
  /** The manifest's audio emitters (for the IIIF export), with lookAt annotations resolved */
  describeAudio: () => ExportAudio[];
  /** The Scene's timeline if it has a duration (see timeline.ts), played by TimelinePlayerService */
  timeline?: TimelinePlayback;
  /**
   * Builds the timeline again for edited timing (see timing-edit.ts), with the same models,
   * lights, audio and interactions. Without a duration the scene behaves as an untimed one:
   * everything is shown as in the manifest, audio autoplays, interactions are as at the start.
   * The lights and audio of the export are described with the timing passed last.
   */
  rebuildTimeline: (model: IIIFSceneModel) => TimelinePlayback | undefined;
}

export interface IIIFLoadedModel {
  url: string;
  meshes: AbstractMesh[];
  /** id of the painting annotation in the imported manifest */
  annotationId: string;
  /** behavior: ["hidden"] in the imported manifest */
  hidden?: boolean;
  /** `t=` of the target */
  during?: IIIFTimeRange;
}

export interface IIIFCameraChoice {
  id: string;
  label: string;
  apply: () => void;
}

interface LookAtSource {
  lookAtAnnotationId?: string;
  lookAtPoint?: Vec3;
}

const DEG_TO_RAD = Math.PI / 180;
const SPOT_LIGHT_EXPONENT = 2;
const toVector3 = (v: Vec3) => new Vector3(v.x, v.y, v.z);
const toBabylonVector = (iiifPoint: Vec3) => toVector3(pointToBabylon(iiifPoint));
const rgbToColor3 = ({ r, g, b }: RGB) => new Color3(r / 255, g / 255, b / 255);

/** Places the model node: IIIF transforms in document order (see placement.ts for the conventions). */
const applyTransforms = (node: TransformNode, transforms: IIIFTransform[]) => {
  const { scaling, rotation, position } = composeIIIFTransforms(transforms);
  node.scaling = scaling;
  node.rotationQuaternion = rotation;
  node.position = position;
};

const getMeshBounds = (meshes: AbstractMesh[]) => {
  const boxes = meshes
    .filter(m => !m.isDisposed())
    .map(m => {
      m.computeWorldMatrix(true);
      return m.getBoundingInfo().boundingBox;
    });
  if (!boxes.length) return undefined;
  const min = boxes.map(b => b.minimumWorld).reduce((a, b) => Vector3.Minimize(a, b));
  const max = boxes.map(b => b.maximumWorld).reduce((a, b) => Vector3.Maximize(a, b));
  return { min, max, size: max.subtract(min), center: min.add(max).scale(0.5) };
};

const parsePolygonZ = (value: string): Vector3[] | undefined => {
  const match = value.match(/POLYGONZ\s*\(\((.*)\)\)/i);
  if (!match) return undefined;
  const points = match[1]
    .split(',')
    .map(point => point.trim().split(/\s+/).map(Number))
    .filter(point => point.length === 3 && point.every(Number.isFinite))
    .map(([x, y, z]) => toBabylonVector({ x, y, z }));
  return points.length >= 4 ? points : undefined;
};

const getCanvasImageUrl = (canvas: Record<string, any>): string | undefined => {
  for (const page of Array.isArray(canvas?.['items']) ? canvas['items'] : []) {
    for (const annotation of Array.isArray(page?.items) ? page.items : []) {
      const body = Array.isArray(annotation?.body) ? annotation.body[0] : annotation?.body;
      if (body?.type !== 'Image' || !body?.id) continue;
      const service = Array.isArray(body.service) ? body.service[0] : body.service;
      const serviceId = service?.id ?? service?.['@id'];
      return serviceId ? `${serviceId}/full/1024,/0/default.jpg` : body.id;
    }
  }
  return undefined;
};

const getCanvasUVs = (canvas: Record<string, any>, polygon: Vector3[]) => {
  const draftOrderUVs = [0, 0, 0, 1, 1, 1, 1, 0];
  const reversedOrderUVs = [0, 0, 1, 0, 1, 1, 0, 1];
  const width = Number(canvas?.['width'] ?? 0);
  const height = Number(canvas?.['height'] ?? 0);
  if (polygon.length < 4 || width <= 0 || height <= 0 || width === height) return draftOrderUVs;
  const firstEdge = Vector3.Distance(polygon[0], polygon[1]);
  const closingEdge = Vector3.Distance(polygon[0], polygon[3]);
  if (firstEdge === 0 || closingEdge === 0) return draftOrderUVs;
  const edgeRatio = firstEdge / closingEdge;
  return Math.abs(edgeRatio - width / height) < Math.abs(edgeRatio - height / width)
    ? reversedOrderUVs
    : draftOrderUVs;
};

/**
 * Triangle indices for the image side and the background side of a Canvas quad.
 * The image side faces where the Canvas front points: the side from which top-left → top-right
 * runs to the right and top-left → bottom-left runs down, i.e. (TR - TL) × (TL - BL) in IIIF space.
 */
const canvasFaceIndices = (corners: Vec3[], polygon: Vector3[]): [number[], number[]] => {
  const [tl, tr, , bl] = corners.map(c => new Vector3(c.x, c.y, c.z));
  const frontIIIF = Vector3.Cross(tr.subtract(tl), tl.subtract(bl));
  const front = toBabylonVector({ x: frontIIIF.x, y: frontIIIF.y, z: frontIIIF.z });
  const a: number[] = [0, 1, 2, 0, 2, 3];
  const b: number[] = [0, 2, 1, 0, 3, 2];
  const normals: number[] = [];
  VertexData.ComputeNormals(
    polygon.flatMap(p => p.asArray()),
    a,
    normals,
  );
  const normalA = new Vector3(normals[0], normals[1], normals[2]);
  return Vector3.Dot(normalA, front) >= 0 ? [a, b] : [b, a];
};

/**
 * Half height of an orthographic view centred on `target` that shows the whole bounding box,
 * measured in the camera's view plane (the box may be off-centre).
 */
const orthoHalfHeightToFit = (
  bounds: ReturnType<typeof getMeshBounds>,
  position: Vector3,
  target: Vector3,
  aspect: number,
) => {
  if (!bounds) return 1;
  const forward = target.subtract(position);
  if (forward.lengthSquared() === 0) forward.set(0, 0, -1);
  forward.normalize();
  const worldUp =
    Math.abs(Vector3.Dot(forward, Vector3.Up())) > 0.999 ? Vector3.Forward() : Vector3.Up();
  const right = Vector3.Cross(worldUp, forward).normalize();
  const up = Vector3.Cross(forward, right).normalize();
  const { min, max } = bounds;
  let half = 0;
  for (const x of [min.x, max.x])
    for (const y of [min.y, max.y])
      for (const z of [min.z, max.z]) {
        const d = new Vector3(x, y, z).subtract(target);
        half = Math.max(
          half,
          Math.abs(Vector3.Dot(d, up)),
          Math.abs(Vector3.Dot(d, right)) / aspect,
        );
      }
  return Math.max(half * 1.1, 0.01);
};

/** Current frame of a playing or paused animation group, undefined if it is not running. */
const currentFrame = (group: AnimationGroup) =>
  group.animatables.length ? group.animatables[0].masterFrame : undefined;

/**
 * Plays an animation group once, forwards or (negative speed) backwards. A running animation
 * continues from its current frame, so reversing it halfway turns it around smoothly; otherwise it
 * starts from its first (forwards) or last (backwards) frame.
 */
const playAnimation = (group: AnimationGroup, speed: number) => {
  const backwards = speed < 0;
  const from = currentFrame(group) ?? (backwards ? group.to : group.from);
  group.stop();
  group.start(false, Math.abs(speed) || 1, from, backwards ? group.from : group.to);
};

const framesPerSecond = (group: AnimationGroup) =>
  group.targetedAnimations[0]?.animation.framePerSecond || 60;

/** Length of an animation group in seconds. */
const animationSeconds = (group: AnimationGroup) =>
  (group.to - group.from) / framesPerSecond(group);

/** Audio an interaction starts (and does not merely animate) waits for it; other audio autoplays. */
const startedByInteraction = (model: IIIFSceneModel): Set<string> =>
  new Set(
    (model.interactions ?? [])
      .flatMap(interaction => interaction.steps)
      .filter(step => !step.animation && step.actions.includes('start'))
      .map(step => step.annotationId),
  );

/**
 * Puts an animation group where a timeline has it: reset (inactive), or at a position (seconds)
 * from which it plays on (backwards for a negative speed) or where it stays.
 */
const applyAnimation = (group: AnimationGroup, play: ResolvedPlay) => {
  group.stop();
  if (!play.active) {
    group.reset();
    return;
  }
  const frame = group.from + play.position * framesPerSecond(group);
  const backwards = play.speed < 0;
  group.start(false, Math.abs(play.speed) || 1, frame, backwards ? group.from : group.to);
  group.goToFrame(frame);
  if (!play.playing) group.pause();
};

/** Placeholder preview for imported IIIF scenes (they have no Kompakkt preview image). */
export const IIIF_SCENE_PREVIEW = 'assets/image-not-found.png';

@Service()
export class IIIFSceneBuilderService {
  /** meshes whose click triggers an IIIF action (a click on them selects no object) */
  readonly triggerMeshes = signal<ReadonlySet<AbstractMesh>>(new Set());
  private babylon = inject(BabylonService);
  private audioEngine = inject(AudioEngineService);
  /** fov/near/far of a Babylon camera before a IIIF camera was applied to it */
  private cameraDefaults = new WeakMap<object, { fov: number; minZ: number; maxZ: number }>();

  public async build(model: IIIFSceneModel): Promise<IIIFBuildResult> {
    const scene = this.babylon.getScene();
    const entitySettings = structuredClone(minimalSettings) as IEntitySettings;
    (entitySettings as any).skipInitialCameraSetup = true;
    // An empty preview marks an entity as "still in upload", which blocks annotating.
    // Imported IIIF scenes have no Kompakkt preview, so use the placeholder image.
    entitySettings.preview = IIIF_SCENE_PREVIEW;
    scene.environmentIntensity = 1;

    if (model.backgroundColor) {
      const color = { ...model.backgroundColor, a: 1 };
      entitySettings.background = { color, effect: false };
      this.babylon.setBackgroundColor(color);
      this.babylon.setBackgroundImage(false);
      this.babylon.hideBackgroundHelpers();
    }

    const meshes: AbstractMesh[] = [];
    const transformNodes: TransformNode[] = [];
    const annotationPositions = new Map<string, Vector3>();

    const loadedModels: IIIFLoadedModel[] = [];
    const modelNodes = new Map<string, TransformNode>();
    const modelAnimations = new Map<string, AnimationGroup[]>();
    for (const item of model.models) {
      const firstMesh = meshes.length;
      const built = await this.buildModel(item, meshes);
      if (!built) continue;
      const { node, animationGroups } = built;
      modelAnimations.set(item.annotationId, animationGroups);
      loadedModels.push({
        url: item.url,
        meshes: meshes.slice(firstMesh),
        annotationId: item.annotationId,
        ...(item.hidden ? { hidden: true } : {}),
        ...(item.during ? { during: item.during } : {}),
      });
      transformNodes.push(node);
      modelNodes.set(item.annotationId, node);
      annotationPositions.set(item.annotationId, node.position.clone());
    }
    for (const item of model.canvases) {
      const node = this.buildCanvas(item, meshes);
      if (node) transformNodes.push(node);
    }
    // Comments on a model are anchored on its surface.
    for (const comment of model.comments) {
      const anchor = comment.anchorAnnotationId;
      const anchorMeshes = loadedModels.find(m => m.annotationId === anchor)?.meshes;
      if (anchorMeshes) comment.point = this.anchorPoint(anchorMeshes);
    }
    // Comments can be looked at, too (lookAt referencing a commenting annotation).
    for (const comment of model.comments) {
      annotationPositions.set(comment.annotationId, toBabylonVector(comment.point));
    }

    const builtLights = model.lights.map(light => this.buildLight(light, annotationPositions));
    const audio = this.buildAudio(model, annotationPositions);
    // behavior: ["hidden"]: off until an activating annotation shows it (lights are named by id).
    const setVisible = (annotationId: string, visible: boolean) => {
      modelNodes.get(annotationId)?.setEnabled(visible);
      scene.getLightByName(annotationId)?.setEnabled(visible);
      audio.get(annotationId)?.setHidden(!visible);
    };
    model.models.filter(m => m.hidden).forEach(m => setVisible(m.annotationId, false));
    model.lights.filter(l => l.hidden).forEach(l => setVisible(l.annotationId, false));
    // Only lights that are on count: a manifest whose lights are all hidden still gets the default lighting.
    const hasExplicitLights = builtLights.some(
      (built, index) => built && !model.lights[index].hidden,
    );
    if (hasExplicitLights && meshes.length) {
      scene.environmentIntensity = 0;
      meshes.forEach(mesh => {
        if (mesh.material instanceof PBRMaterial) mesh.material.environmentIntensity = 0;
      });
    }

    const interactions = this.setUpInteractions(
      model,
      setVisible,
      modelAnimations,
      loadedModels,
      audio,
    );
    const timeline = this.setUpTimeline(model, setVisible, modelAnimations, audio, interactions);

    const defaultCamera = model.cameras.find(camera => !camera.hidden);
    const applyCamera = defaultCamera
      ? () => this.applyExplicitCamera(defaultCamera, annotationPositions, meshes)
      : () => this.automoveCamera(transformNodes);

    const annotations = this.buildAnnotations(model, meshes, annotationPositions);

    const cameraChoices: IIIFCameraChoice[] = defaultCamera?.choiceGroup
      ? model.cameras
          .filter(camera => camera.choiceGroup === defaultCamera.choiceGroup)
          .map((camera, index) => ({
            id: camera.annotationId,
            label:
              camera.label ??
              `${camera.projection === 'orthographic' ? 'Orthographic' : 'Perspective'} camera ${index + 1}`,
            apply: () => this.applyExplicitCamera(camera, annotationPositions, meshes),
          }))
      : [];

    let current = model;
    const rebuildTimeline = (next: IIIFSceneModel) => {
      const wasTimed = !!current.duration;
      const previous = current;
      current = next;
      // Media the old timeline drove stop; the new timeline (or the untimed scene) sets them.
      audio.forEach(emitter => emitter.seek(0, false));
      // Animations of the old timeline's timed interactions go back to their rest state; the new
      // timeline (or the untimed scene) starts them again where they apply.
      if (wasTimed) {
        for (const step of (previous.interactions ?? []).filter(i => i.at).flatMap(i => i.steps)) {
          if (!step.animation) continue;
          const group = modelAnimations
            .get(step.annotationId)
            ?.find(g => g.name === step.animation!.name);
          if (group)
            applyAnimation(group, {
              active: false,
              playing: false,
              position: 0,
              speed: 1,
              epoch: 0,
            });
        }
      }
      if (next.duration)
        return this.setUpTimeline(next, setVisible, modelAnimations, audio, interactions);
      for (const item of [...next.models, ...next.lights, ...(next.audio ?? [])]) {
        setVisible(item.annotationId, !item.hidden);
      }
      for (const interaction of next.interactions ?? []) {
        interactions.setEnabled(interaction.annotationId, !interaction.disabled);
      }
      const waiting = startedByInteraction(next);
      audio.forEach((emitter, id) => {
        if (!waiting.has(id)) emitter.seek(0, true);
      });
      return undefined;
    };

    return {
      meshes,
      annotations,
      entitySettings,
      hasExplicitLights,
      hasExplicitCamera: !!defaultCamera,
      applyCamera,
      cameraChoices,
      models: loadedModels,
      describeCamera: defaultCamera
        ? () => this.describeCamera(defaultCamera, annotationPositions, meshes)
        : undefined,
      describeCameraAlternatives: () =>
        defaultCamera?.choiceGroup
          ? model.cameras
              .filter(
                camera =>
                  camera.choiceGroup === defaultCamera.choiceGroup && camera !== defaultCamera,
              )
              .map(camera => this.describeCamera(camera, annotationPositions, meshes))
          : [],
      activateComment: (commentId: string) => {
        const comment = model.comments.find(c => c.annotationId === commentId);
        for (const step of comment?.activationSteps ?? []) {
          for (const action of step.actions) setVisible(step.annotationId, action === 'show');
        }
        interactions.trigger(commentId);
      },
      describeLights: () =>
        current.lights
          .filter((_, index) => builtLights[index])
          .map(light => this.describeLight(light, annotationPositions)),
      describeAudio: () =>
        (current.audio ?? []).map(item => this.describeAudio(item, annotationPositions)),
      rebuildTimeline,
      ...(timeline ? { timeline } : {}),
    };
  }

  /**
   * The audio emitters of the scene. Audio an interaction starts waits for it; other audio plays
   * when the scene is shown (as far as the browser allows, see createAudioEmitter). Hidden audio
   * plays muted until shown. In a Scene with a duration, the timeline plays all audio. The
   * emitters stop when the scene is cleared.
   */
  private buildAudio(
    model: IIIFSceneModel,
    positions: Map<string, Vector3>,
  ): Map<string, AudioEmitter> {
    const items = model.audio ?? [];
    const emitters = new Map<string, AudioEmitter>();
    if (!items.length) return emitters;
    const waiting = startedByInteraction(model);
    const audioEngine = this.audioEngine.get();
    for (const item of items) {
      emitters.set(
        item.annotationId,
        createAudioEmitter(item, audioEngine, {
          position: item.position ? toBabylonVector(item.position) : undefined,
          lookAt: item.kind === 'spot' ? this.resolveLookAt(item, positions) : undefined,
          autoplay: !model.duration && !waiting.has(item.annotationId),
        }),
      );
    }
    this.babylon.onClearSceneObservable.addOnce(() =>
      emitters.forEach(emitter => emitter.dispose()),
    );
    return emitters;
  }

  /** An audio emitter as in the manifest, with a lookAt annotation resolved to its position. */
  private describeAudio(item: IIIFAudioItem, positions: Map<string, Vector3>): ExportAudio {
    const lookAt = item.kind === 'spot' ? this.resolveLookAt(item, positions) : undefined;
    return {
      kind: item.kind,
      sourceId: item.annotationId,
      source: item.source,
      ...(item.hidden ? { hidden: true } : {}),
      ...(item.labelMap ? { label: item.labelMap } : {}),
      ...(item.position ? { position: item.position } : {}),
      ...(lookAt ? { lookAt: pointToIIIF({ x: lookAt.x, y: lookAt.y, z: lookAt.z }) } : {}),
      ...(item.transforms.length ? { transforms: item.transforms } : {}),
      ...(item.volume !== undefined ? { volume: item.volume } : {}),
      ...(item.angle !== undefined ? { angle: item.angle } : {}),
      ...(item.timeMode ? { timeMode: item.timeMode } : {}),
      ...(item.during ? { during: item.during } : {}),
    };
  }

  protected buildAnnotations(
    model: IIIFSceneModel,
    meshes: AbstractMesh[],
    positions: Map<string, Vector3> = new Map(),
  ): IAnnotation[] {
    const bounds = getMeshBounds(meshes);
    // At least 1 for scenes of human size, closer for small objects (e.g. a light switch of a few cm).
    const size = bounds?.size.length();
    const viewDistance = size ? Math.max(size * 0.75, Math.min(1, size * 2)) : 3;

    return model.comments.map((comment, index) => {
      const target = pointToBabylon(comment.point);
      // A comment on a model is anchored and viewed from the front (see anchorPoint).
      const normal = comment.anchorAnnotationId
        ? { x: 0, y: 0, z: 1 }
        : this.surfaceNormal(target, meshes, bounds);
      const camera = this.withResolvedLookAt(
        model.cameras.find(c => c.annotationId === comment.cameraAnnotationId),
        positions,
      );
      const perspective =
        (camera && perspectiveFromCamera(camera, comment.point)) ??
        perspectiveAlongNormal(target, normal, viewDistance);
      return commentToAnnotation(comment, index + 1, perspective, normal);
    });
  }

  /**
   * A camera whose `lookAt` references an annotation (a model or a comment), with that reference
   * resolved to the annotation's position. An unknown reference falls back to the comment point.
   */
  private withResolvedLookAt(
    camera: IIIFCameraItem | undefined,
    positions: Map<string, Vector3>,
  ): IIIFCameraItem | undefined {
    if (!camera?.lookAtAnnotationId || camera.lookAtPoint) return camera;
    const target = positions.get(camera.lookAtAnnotationId);
    if (!target) {
      console.warn(
        `[IIIF] Camera ${camera.annotationId}: lookAt annotation ${camera.lookAtAnnotationId} not found, looking at the comment instead`,
      );
      return camera;
    }
    return { ...camera, lookAtPoint: pointToIIIF({ x: target.x, y: target.y, z: target.z }) };
  }

  /** Normal at the comment point via a raycast from outside; fallback: direction from the center. */
  private surfaceNormal(
    target: Vec3,
    meshes: AbstractMesh[],
    bounds: ReturnType<typeof getMeshBounds>,
  ): Vec3 {
    const point = toVector3(target);
    const outward = point.subtract(bounds?.center ?? Vector3.Zero());
    if (outward.lengthSquared() === 0) outward.copyFrom(Vector3.Up());
    outward.normalize();

    const reach = bounds ? bounds.size.length() : 1;
    const ray = new Ray(point.add(outward.scale(reach)), outward.negate(), reach * 2);
    const pick = this.babylon.getScene().pickWithRay(ray, mesh => meshes.includes(mesh));
    // The first hit may be a different surface (concave meshes, overhangs): only trust it near the point.
    const tolerance = bounds ? Math.max(bounds.size.length() * 0.02, 1e-4) : 1e-4;
    const nearPoint =
      !!pick?.hit && !!pick.pickedPoint && Vector3.Distance(pick.pickedPoint, point) <= tolerance;
    const normal = (nearPoint ? pick?.getNormal(true, true) : null) ?? outward;
    return { x: normal.x, y: normal.y, z: normal.z };
  }

  private async buildModel(item: IIIFModelItem, meshes: AbstractMesh[]) {
    const loaded = await this.babylon.addEntityToScene(item.url);
    if (!loaded?.length) {
      console.warn('[IIIF] Model could not be loaded', item.url);
      return undefined;
    }
    // The loader result of this model (set by addEntityToScene) holds its animations.
    const animationGroups = this.babylon.containers.entity()?.animationGroups ?? [];
    meshes.push(...loaded);
    const node = new TransformNode(`transformNode-${item.url}`, this.babylon.getScene());
    loaded.filter(mesh => !mesh.parent).forEach(mesh => mesh.setParent(node));
    applyTransforms(node, item.transforms);
    if (item.position) node.position.addInPlace(toBabylonVector(item.position));
    return { node, animationGroups };
  }

  /**
   * Where a comment on a model is anchored (IIIF space): the surface point seen from the front
   * (+z, as by the default camera, see automoveCamera) in the centre of the model's bounding box,
   * or the front centre of the box if the ray misses.
   */
  private anchorPoint(meshes: AbstractMesh[]): Vec3 {
    const bounds = getMeshBounds(meshes);
    if (!bounds) return { x: 0, y: 0, z: 0 };
    const reach = Math.max(bounds.size.length(), 1e-3);
    const origin = new Vector3(bounds.center.x, bounds.center.y, bounds.max.z + reach);
    const ray = new Ray(origin, Vector3.Backward(), reach * 3);
    const pick = this.babylon.getScene().pickWithRay(ray, mesh => meshes.includes(mesh));
    const point =
      pick?.hit && pick.pickedPoint
        ? pick.pickedPoint
        : new Vector3(bounds.center.x, bounds.center.y, bounds.max.z);
    return pointToIIIF({ x: point.x, y: point.y, z: point.z });
  }

  /**
   * Interactive activating annotations: animations they act on start paused at their first frame
   * (the glTF loader starts the first animation of a model), and clicking a model that triggers an
   * interaction runs it.
   */
  private setUpInteractions(
    model: IIIFSceneModel,
    setVisible: (annotationId: string, visible: boolean) => void,
    modelAnimations: Map<string, AnimationGroup[]>,
    loadedModels: IIIFLoadedModel[],
    audio: Map<string, AudioEmitter>,
  ) {
    const interactions = model.interactions ?? [];
    const findGroup = (annotationId: string, name: string) => {
      const group = modelAnimations.get(annotationId)?.find(g => g.name === name);
      if (!group) console.warn(`[IIIF] Animation "${name}" not found in model ${annotationId}`);
      return group;
    };
    for (const step of interactions.flatMap(i => i.steps)) {
      const group = step.animation && findGroup(step.annotationId, step.animation.name);
      if (group) {
        group.stop();
        group.reset();
      }
    }

    const effects: InteractionEffects = {
      setVisible,
      startAnimation: (annotationId, name, speed) => {
        const group = findGroup(annotationId, name);
        if (group) playAnimation(group, speed);
      },
      stopAnimation: (annotationId, name) => findGroup(annotationId, name)?.pause(),
      resetAnimation: (annotationId, name) => {
        const group = findGroup(annotationId, name);
        group?.stop();
        group?.reset();
      },
      startAudio: annotationId => audio.get(annotationId)?.start(),
      stopAudio: annotationId => audio.get(annotationId)?.stop(),
      resetAudio: annotationId => audio.get(annotationId)?.reset(),
    };
    const runner = createInteractionRunner(interactions, effects);

    this.listenForModelClicks(
      new Map(
        loadedModels
          .filter(loaded => runner.triggers.has(loaded.annotationId))
          .flatMap(loaded => loaded.meshes.map(mesh => [mesh, loaded.annotationId] as const)),
      ),
      annotationId => runner.trigger(annotationId),
    );
    return runner;
  }

  /**
   * A Scene with a duration plays on a timeline (see timeline.ts). Its effects show and hide
   * models, lights and audio, enable and disable interactions, and put animations and audio where
   * the timeline has them. Clicks keep working; seeking applies the timeline's state again.
   */
  private setUpTimeline(
    model: IIIFSceneModel,
    setVisible: (annotationId: string, visible: boolean) => void,
    modelAnimations: Map<string, AnimationGroup[]>,
    audio: Map<string, AudioEmitter>,
    interactions: InteractionRunner,
  ): TimelinePlayback | undefined {
    const group = (annotationId: string, name: string) =>
      modelAnimations.get(annotationId)?.find(g => g.name === name);
    const timeline = buildTimeline(model, {
      animation: (annotationId, name) => {
        const found = group(annotationId, name);
        return found ? animationSeconds(found) : undefined;
      },
      audio: annotationId =>
        audio.get(annotationId)?.length() ??
        model.audio?.find(item => item.annotationId === annotationId)?.source.duration,
    });
    if (!timeline) return undefined;
    const commentTimes = new Map(
      model.comments
        .filter(comment => comment.time !== undefined)
        .map(comment => [comment.annotationId, comment.time!] as const),
    );
    return createTimelinePlayback(
      timeline,
      {
        setVisible,
        setEnabled: (id, enabled) => interactions.setEnabled(id, enabled),
        setAnimation: (annotationId, name, play) => {
          const found = group(annotationId, name);
          if (found) applyAnimation(found, play);
        },
        setAudio: (annotationId, play) =>
          audio.get(annotationId)?.seek(play.position, play.playing),
      },
      commentTimes,
    );
  }

  /**
   * Clicking (tapping, not dragging) a mesh of a trigger model calls `onClick` with the model's
   * annotation id; the cursor is a pointer over them. Kompakkt keeps models unpickable while
   * viewing, so the trigger meshes are picked by their own predicate; other pickable meshes in
   * front of them (e.g. comment markers) take precedence. The listeners end with the meshes.
   */
  private listenForModelClicks(
    triggerMeshes: Map<AbstractMesh, string>,
    onClick: (annotationId: string) => void,
  ) {
    this.triggerMeshes.set(new Set(triggerMeshes.keys()));
    if (!triggerMeshes.size) return;
    const scene = this.babylon.getScene();
    const pickTrigger = () => {
      const pick = scene.pick(
        scene.pointerX,
        scene.pointerY,
        mesh => mesh.isEnabled() && mesh.isVisible && (triggerMeshes.has(mesh) || mesh.isPickable),
      );
      return pick?.pickedMesh ? triggerMeshes.get(pick.pickedMesh) : undefined;
    };
    const canvas = scene.getEngine().getRenderingCanvas();
    let hovering = false;
    const observer = scene.onPointerObservable.add(info => {
      if (info.type === PointerEventTypes.POINTERTAP) {
        const annotationId = pickTrigger();
        if (annotationId) onClick(annotationId);
      } else if (info.type === PointerEventTypes.POINTERMOVE && canvas) {
        const over = pickTrigger() !== undefined;
        if (over !== hovering) canvas.style.cursor = over ? 'pointer' : '';
        hovering = over;
      }
    });
    const [firstMesh] = triggerMeshes.keys();
    firstMesh.onDisposeObservable.addOnce(() => {
      scene.onPointerObservable.remove(observer);
      this.triggerMeshes.set(new Set());
      if (hovering && canvas) canvas.style.cursor = '';
    });
  }

  private buildCanvas(item: IIIFCanvasItem, meshes: AbstractMesh[]) {
    const polygon = item.corners
      ? item.corners.map(corner => toBabylonVector(corner))
      : item.polygonZ
        ? parsePolygonZ(item.polygonZ)
        : undefined;
    if (!polygon) {
      console.warn('[IIIF] Invalid Canvas placement', item);
      return undefined;
    }
    const scene = this.babylon.getScene();
    const canvas = item.canvas;
    const canvasId = String(canvas['id'] ?? 'iiif-canvas');
    // Corners are ordered top-left, top-right, bottom-right, bottom-left (texture invertY: v = 1 is the top).
    const uvs = item.corners ? [0, 1, 1, 1, 1, 0, 0, 0] : getCanvasUVs(canvas, polygon);
    const [frontIndices, backIndices] = item.corners
      ? canvasFaceIndices(item.corners, polygon)
      : [
          [0, 1, 2, 0, 2, 3],
          [0, 2, 1, 0, 3, 2],
        ];
    const background =
      typeof canvas['backgroundColor'] === 'string'
        ? hexToRgb(canvas['backgroundColor'])
        : undefined;
    const backgroundColor = background ? rgbToColor3(background) : Color3.White();

    const createSide = (name: string, indices: number[], material: StandardMaterial) => {
      const plane = new Mesh(name, scene);
      const vertexData = new VertexData();
      vertexData.positions = polygon.flatMap(point => point.asArray());
      vertexData.indices = indices;
      vertexData.uvs = uvs;
      const normals: number[] = [];
      VertexData.ComputeNormals(vertexData.positions, vertexData.indices, normals);
      vertexData.normals = normals;
      vertexData.applyToMesh(plane);
      plane.material = material;
      plane.renderingGroupId = 1;
      return plane;
    };

    const imageUrl = getCanvasImageUrl(canvas);
    const texture = imageUrl ? new Texture(imageUrl, scene, false, true) : undefined;
    const imageMaterial = new StandardMaterial(`${canvasId}-image-material`, scene);
    imageMaterial.diffuseColor = imageUrl ? Color3.White() : backgroundColor;
    if (texture) {
      imageMaterial.diffuseTexture = texture;
      imageMaterial.emissiveTexture = texture;
      imageMaterial.emissiveColor = Color3.White();
    }
    imageMaterial.backFaceCulling = true;

    const backgroundMaterial = new StandardMaterial(`${canvasId}-background-material`, scene);
    backgroundMaterial.diffuseColor = backgroundColor;
    backgroundMaterial.emissiveColor = backgroundColor;
    if (!background && texture) {
      backgroundMaterial.diffuseTexture = texture;
      backgroundMaterial.emissiveTexture = texture;
      backgroundMaterial.emissiveColor = Color3.White();
    }
    backgroundMaterial.backFaceCulling = true;

    const imagePlane = createSide(`${canvasId}-image`, frontIndices, imageMaterial);
    const backgroundPlane = createSide(`${canvasId}-background`, backIndices, backgroundMaterial);
    const node = new TransformNode(`transformNode-${canvasId}`, scene);
    imagePlane.setParent(node);
    backgroundPlane.setParent(node);
    meshes.push(imagePlane, backgroundPlane);
    return node;
  }

  protected resolveLookAt(source: LookAtSource, positions: Map<string, Vector3>) {
    if (source.lookAtAnnotationId) return positions.get(source.lookAtAnnotationId);
    if (source.lookAtPoint) return toBabylonVector(source.lookAtPoint);
    return undefined;
  }

  /** A light as in the manifest, with a lookAt annotation resolved to its position (IIIF space). */
  private describeLight(light: IIIFLightItem, positions: Map<string, Vector3>): ExportLight {
    const lookAt = this.resolveLookAt(light, positions);
    return {
      kind: light.kind,
      sourceId: light.annotationId,
      ...(light.hidden ? { hidden: true } : {}),
      ...(light.labelMap ? { label: light.labelMap } : {}),
      ...(light.position ? { position: light.position } : {}),
      ...(lookAt ? { lookAt: pointToIIIF({ x: lookAt.x, y: lookAt.y, z: lookAt.z }) } : {}),
      ...(light.transforms.length ? { transforms: light.transforms } : {}),
      ...(light.color ? { color: light.color } : {}),
      ...(light.intensity !== undefined ? { intensity: light.intensity } : {}),
      ...(light.angle !== undefined ? { angle: light.angle } : {}),
      ...(light.during ? { during: light.during } : {}),
    };
  }

  /** Returns true if a light was created. */
  protected buildLight(light: IIIFLightItem, positions: Map<string, Vector3>): boolean {
    const scene = this.babylon.getScene();
    const intensity = light.intensity ?? 1;
    const diffuse = light.color ? rgbToColor3(light.color) : Color3.White();

    if (light.kind === 'ambient') {
      const ambient = new HemisphericLight(light.annotationId, Vector3.Up(), scene);
      ambient.diffuse = diffuse;
      ambient.groundColor = diffuse;
      ambient.specular = Color3.Black();
      ambient.intensity = intensity;
      return true;
    }

    if (light.kind === 'directional') {
      const position = light.position ? toBabylonVector(light.position) : Vector3.Zero();
      const lookAt = this.resolveLookAt(light, positions);
      const base = lookAt ? lookAt.subtract(position).normalize() : Vector3.Down();
      const directional = new DirectionalLight(
        light.annotationId,
        rotateDirection(base, light.transforms),
        scene,
      );
      directional.diffuse = diffuse;
      directional.position = position;
      directional.intensity = intensity;
      return true;
    }

    if (light.kind === 'point' || light.kind === 'spot') {
      const position = light.position ? toBabylonVector(light.position) : Vector3.Zero();
      if (light.kind === 'point') {
        const point = new PointLight(light.annotationId, position, scene);
        point.diffuse = diffuse;
        point.intensity = intensity;
        return true;
      }
      const lookAt = this.resolveLookAt(light, positions);
      const toLookAt = lookAt?.subtract(position);
      const direction =
        toLookAt && toLookAt.lengthSquared() > 1e-12
          ? toLookAt.normalize()
          : rotateDirection(Vector3.Down(), light.transforms);
      // IIIF angle is the half-angle in degrees; Babylon expects the full cone angle in radians.
      const halfAngle = Math.min(Math.max(light.angle ?? 90, 1e-3), 90);
      const spot = new SpotLight(
        light.annotationId,
        position,
        direction,
        2 * halfAngle * DEG_TO_RAD,
        SPOT_LIGHT_EXPONENT,
        scene,
      );
      spot.diffuse = diffuse;
      spot.intensity = intensity;
      return true;
    }

    console.warn(`[IIIF] Light type "${light.kind}" is not supported yet`);
    return false;
  }

  /** Position, target and orthographic half height the camera is displayed with (Babylon space). */
  private resolveCamera(
    camera: IIIFCameraItem,
    positions: Map<string, Vector3>,
    meshes: AbstractMesh[],
  ) {
    const bounds = getMeshBounds(meshes);
    const translation = camera.transforms
      .filter(t => t.kind === 'translate')
      .reduce<Vector3 | undefined>(
        (sum, t) => (sum ?? Vector3.Zero()).add(toBabylonVector(t.value)),
        undefined,
      );
    const position = camera.position
      ? toBabylonVector(camera.position)
      : (translation ?? Vector3.Zero());
    const direction = camera.transforms.some(t => t.kind === 'rotate')
      ? rotateDirection(new Vector3(0, 0, -1), camera.transforms)
      : undefined;
    const target =
      this.resolveLookAt(camera, positions) ??
      (direction
        ? position.add(
            direction.scale(bounds ? Math.max(Vector3.Distance(position, bounds.center), 1) : 1),
          )
        : (bounds?.center ?? position.add(new Vector3(0, 0, -1))));

    const canvas = this.babylon.getCanvas();
    const aspect = (canvas.clientWidth || 1) / (canvas.clientHeight || 1);
    const halfHeight =
      camera.projection !== 'orthographic'
        ? undefined
        : camera.viewHeight !== undefined && camera.viewHeight > 0
          ? camera.viewHeight / 2
          : orthoHalfHeightToFit(bounds, position, target, aspect);
    return { position, target, halfHeight, aspect };
  }

  /** The camera as displayed, in IIIF space, for the IIIF export. */
  private describeCamera(
    camera: IIIFCameraItem,
    positions: Map<string, Vector3>,
    meshes: AbstractMesh[],
  ): ExportCamera {
    const { position, target, halfHeight } = this.resolveCamera(camera, positions, meshes);
    const toIIIF = (v: Vector3) => pointToIIIF({ x: v.x, y: v.y, z: v.z });
    return {
      projection: camera.projection,
      position: toIIIF(position),
      target: toIIIF(target),
      ...(halfHeight !== undefined ? { viewHeight: halfHeight * 2 } : {}),
      ...(camera.fieldOfView !== undefined ? { fieldOfView: camera.fieldOfView } : {}),
      ...(camera.near !== undefined ? { near: camera.near } : {}),
      ...(camera.far !== undefined ? { far: camera.far } : {}),
      ...(camera.label !== undefined ? { label: camera.label } : {}),
      ...(camera.labelMap ? { labelMap: camera.labelMap } : {}),
    };
  }

  private applyExplicitCamera(
    camera: IIIFCameraItem,
    positions: Map<string, Vector3>,
    meshes: AbstractMesh[],
  ) {
    const { position, target, halfHeight, aspect } = this.resolveCamera(camera, positions, meshes);

    this.babylon.cameraManager.setCameraType('ArcRotateCamera');
    const active = this.babylon.getScene().activeCamera as any;
    active.setTarget(target, true);
    if (typeof active.setPosition === 'function') {
      active.setPosition(position.clone());
    } else {
      active.position = position.clone();
    }

    active.mode = halfHeight !== undefined ? Camera.ORTHOGRAPHIC_CAMERA : Camera.PERSPECTIVE_CAMERA;
    if (halfHeight !== undefined) {
      active.orthoTop = halfHeight;
      active.orthoBottom = -halfHeight;
      active.orthoLeft = -halfHeight * aspect;
      active.orthoRight = halfHeight * aspect;
    }
    active.attachControl(this.babylon.getCanvas(), false);

    // Values not given by the manifest fall back to the camera's own defaults, so switching
    // between the cameras of a Choice does not carry over the previous camera's values.
    if (!this.cameraDefaults.has(active)) {
      this.cameraDefaults.set(active, { fov: active.fov, minZ: active.minZ, maxZ: active.maxZ });
    }
    const defaults = this.cameraDefaults.get(active)!;
    active.fov = camera.fieldOfView !== undefined ? camera.fieldOfView * DEG_TO_RAD : defaults.fov;
    // Babylon's near plane must be > 0; IIIF allows 0 (the default when not given).
    active.minZ = camera.near !== undefined && camera.near > 0 ? camera.near : defaults.minZ;
    active.maxZ = camera.far !== undefined && camera.far > active.minZ ? camera.far : defaults.maxZ;
  }

  /**
   * Without a camera in the manifest: looks at the front of the scene (from +z, which is +z in
   * both IIIF and Babylon space), far enough away for its bounding sphere to fit the view.
   */
  private automoveCamera(transformNodes: TransformNode[]) {
    const meshes = transformNodes.flatMap(node => {
      node.computeWorldMatrix(true);
      return node.getChildMeshes(false).filter(mesh => mesh.getTotalVertices() > 0);
    });
    const bounds = getMeshBounds(meshes);
    if (!bounds) return;
    const camera = this.babylon.cameraManager.getActiveCamera();
    const fov = camera?.fov || 0.8;
    const radius = Math.max(bounds.size.length() / 2 / Math.sin(fov / 2), 0.1);
    this.babylon.cameraManager.smoothCameraTransitionFromSpherical({
      camera,
      scene: this.babylon.getScene(),
      alpha: Math.PI / 2,
      beta: Math.PI / 2,
      radius,
      target: bounds.center,
    });
  }
}
