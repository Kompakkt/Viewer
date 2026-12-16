import type { RGB } from './color';
import type { Vec3 } from './coordinates';
import type { LanguageMap } from './types';

/** All vectors in this model are in IIIF space (right-handed). */
export interface IIIFTransform {
  kind: 'scale' | 'rotate' | 'translate';
  value: Vec3;
}

/** An interval of a Scene's timeline in seconds. start = end: never present. */
export interface IIIFTimeRange {
  start: number;
  end: number;
}

export interface IIIFModelItem {
  annotationId: string;
  /** `t=` of the target: only present during this interval of the Scene's timeline */
  during?: IIIFTimeRange;
  url: string;
  format?: string;
  transforms: IIIFTransform[];
  /** PointSelector in the target of the painting annotation */
  position?: Vec3;
  /** behavior: ["hidden"] – not shown until an activating annotation shows it */
  hidden?: boolean;
}

export interface IIIFCanvasItem {
  annotationId: string;
  /** Raw Canvas JSON from manifest.items */
  canvas: Record<string, any>;
  /** Value of the PolygonZSelector, e.g. "POLYGONZ((0 0 0, ...))" (older draft form) */
  polygonZ?: string;
  /**
   * Corners in IIIF Scene space (top-left, top-right, bottom-right, bottom-left), computed
   * from the Canvas size, the body transforms and the target PointSelector.
   */
  corners?: Vec3[];
  /** Body transforms and target PointSelector as in the manifest (Canvases placed by corners) */
  transforms?: IIIFTransform[];
  position?: Vec3;
}

export type CameraProjection = 'perspective' | 'orthographic';

export interface IIIFCameraItem {
  annotationId: string;
  /** ID of the camera resource (painting body/source id), used by spec-style `scope` references */
  resourceId?: string;
  projection: CameraProjection;
  /** label in the preferred language */
  label?: string;
  /** label as in the manifest (all languages) */
  labelMap?: LanguageMap;
  position?: Vec3;
  lookAtAnnotationId?: string;
  lookAtPoint?: Vec3;
  transforms: IIIFTransform[];
  /** degrees */
  fieldOfView?: number;
  near?: number;
  far?: number;
  /** OrthographicCamera: height of the view in Scene units */
  viewHeight?: number;
  /** behavior: ["hidden"] – e.g. the camera of a comment, or a non-default Choice alternative */
  hidden: boolean;
  /** Annotation id of the Choice this camera belongs to; cameras of one Choice are switchable. */
  choiceGroup?: string;
}

export type LightKind = 'ambient' | 'directional' | 'point' | 'spot';

export interface IIIFLightItem {
  annotationId: string;
  /** `t=` of the target: only present during this interval of the Scene's timeline */
  during?: IIIFTimeRange;
  kind: LightKind;
  /** behavior: ["hidden"] – off until an activating annotation shows it */
  hidden?: boolean;
  /** label as in the manifest (all languages) */
  labelMap?: LanguageMap;
  color?: RGB;
  intensity?: number;
  /** degrees (SpotLight only) */
  angle?: number;
  position?: Vec3;
  lookAtAnnotationId?: string;
  lookAtPoint?: Vec3;
  transforms: IIIFTransform[];
}

export type AudioKind = 'ambient' | 'point' | 'spot';

/** The Audio content resource an audio emitter plays (its `source`). */
export interface IIIFAudioSource {
  id: string;
  format?: string;
  /** seconds */
  duration?: number;
  label?: LanguageMap;
}

/**
 * An audio emitter painted into the Scene: AmbientAudio (everywhere), PointAudio (from a point)
 * or SpotAudio (from a point towards `lookAt`, within `angle`).
 */
export interface IIIFAudioItem {
  annotationId: string;
  /** `t=` of the target: only present during this interval of the Scene's timeline */
  during?: IIIFTimeRange;
  kind: AudioKind;
  /** behavior: ["hidden"] – muted until an activating annotation shows it */
  hidden?: boolean;
  labelMap?: LanguageMap;
  source: IIIFAudioSource;
  /** relative volume, 0..1 */
  volume?: number;
  /** degrees (SpotAudio only), the half angle of its cone as for a SpotLight */
  angle?: number;
  position?: Vec3;
  lookAtAnnotationId?: string;
  lookAtPoint?: Vec3;
  transforms: IIIFTransform[];
  /** what happens when the audio is shorter than its time in the Scene, e.g. "loop" or "trim" */
  timeMode?: string;
}

/** A TextualBody of a comment */
export interface IIIFTextBody {
  value: string;
  language?: string[];
  format?: string;
  label?: LanguageMap;
}

export interface IIIFComment {
  annotationId: string;
  /** `t=` of the target: only shown during this interval of the Scene's timeline */
  during?: IIIFTimeRange;
  /** where the playhead moves when the comment is selected (PointSelector `instant` or `t=` start) */
  time?: number;
  /** title and description in the preferred language */
  title: string;
  description: string;
  /** All TextualBodies as in the manifest (e.g. the languages of a Choice), for the export */
  bodies?: IIIFTextBody[];
  point: Vec3;
  /**
   * The comment targets a painting annotation (a model) instead of a point: the annotation's id.
   * `point` is a placeholder until the scene is built, which anchors the comment on the model.
   */
  anchorAnnotationId?: string;
  /** ID of the camera annotation in `cameras` referenced by `scope`, resolved after parsing */
  cameraAnnotationId?: string;
  /** show/hide steps of activating annotations targeting this comment, in document order */
  activationSteps?: IIIFActivationStep[];
}

/** One step of an activating annotation: show or hide a model or light (by annotation id). */
export interface IIIFActivationStep {
  annotationId: string;
  /** the supported actions in their order; the last one decides */
  actions: Array<'show' | 'hide'>;
}

/** Actions of an activating annotation's body (IIIF Presentation 4.0) that the viewer runs. */
export type IIIFAction = 'show' | 'hide' | 'enable' | 'disable' | 'start' | 'stop' | 'reset';

/** One body of an interactive activating annotation: actions on one annotation. */
export interface IIIFInteractionStep {
  /** a model, light or audio painting annotation, or an activating annotation (enable/disable) */
  annotationId: string;
  actions: IIIFAction[];
  /**
   * AnimationSelector of a model step: the animation (glTF animation name) that start, stop and
   * reset act on; `speed` (not in the 4.0 specification) plays it faster, or backwards if negative.
   */
  animation?: { name: string; speed?: number };
}

/**
 * An activating annotation that runs when its target is clicked: a model (painting annotation) or a
 * comment. Unlike the show/hide steps of a comment (`activationSteps`), it can be enabled and
 * disabled by other activating annotations (e.g. the two states of a switch) and start animations.
 */
export interface IIIFInteraction {
  annotationId: string;
  /** annotation ids of the models and comments that trigger it */
  targets: string[];
  /** behavior: ["disabled"] – does not run until enabled by another activating annotation */
  disabled: boolean;
  steps: IIIFInteractionStep[];
  /**
   * `scene#t=…`: the playhead reaching `start` runs it (a timed interaction, see timeline.ts);
   * `targets` may then be empty
   */
  at?: IIIFTimeRange;
}

export interface IIIFSceneModel {
  manifestId: string;
  /** label in the preferred language */
  label: string;
  /** labels of the Manifest and the Scene as in the manifest (all languages) */
  labelMap?: LanguageMap;
  sceneLabelMap?: LanguageMap;
  /** summary, metadata, requiredStatement, rights, … of the Manifest as they are (for the export) */
  descriptive?: Record<string, unknown>;
  sceneId: string;
  /** seconds: the Scene plays on a timeline (see timeline.ts) */
  duration?: number;
  backgroundColor?: RGB;
  models: IIIFModelItem[];
  canvases: IIIFCanvasItem[];
  cameras: IIIFCameraItem[];
  lights: IIIFLightItem[];
  /** audio emitters (AmbientAudio, PointAudio, SpotAudio), in document order */
  audio?: IIIFAudioItem[];
  /** in document order = Kompakkt ranking */
  comments: IIIFComment[];
  /** interactive activating annotations (see IIIFInteraction), in document order */
  interactions?: IIIFInteraction[];
  warnings: string[];
}
