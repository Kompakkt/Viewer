/**
 * Pure decisions of the ProcessingService: query parameters, layout per mode, required login,
 * annotation permissions and default settings. Kept free of Angular and Babylon so they can be
 * tested on their own.
 */
import type { IEntity, IEntitySettings } from '@kompakkt/common';
import {
  settings2D,
  settingsAudio,
  settingsEntity,
  settingsFallback,
  settingsKompakktLogo,
} from '../../../assets/settings/settings';
import type { StandaloneParams } from '../standalone/standalone.service';

export type QualitySetting = 'low' | 'medium' | 'high' | 'raw';
export const isQualitySetting = (setting: unknown): setting is QualitySetting =>
  ['low', 'medium', 'high', 'raw'].includes(setting as string);

export type Mode = '' | 'upload' | 'explore' | 'edit' | 'annotation' | 'open' | 'iiif-demo';
export const isMode = (mode: unknown): mode is Mode =>
  ['', 'upload', 'explore', 'edit', 'annotation', 'open', 'iiif-demo'].includes(mode as string);

/** Query parameters of the viewer (see the URL parameters in the README). */
export interface QueryParams extends StandaloneParams {
  model?: string;
  entity?: string;
  compilation?: string;
  quality?: string;
  mode?: string;
  standalone?: string;
  transparent?: string;
}
export const isQueryParams = (params: unknown): params is QueryParams =>
  params !== undefined && params !== null && typeof params === 'object' && !Array.isArray(params);

/** What the query parameters ask for. Unknown quality and mode values are left out. */
export interface ViewerRequest {
  entityId?: string;
  compilationId?: string;
  quality?: QualitySetting;
  mode: Mode;
  /** Standalone mode without a backend (`standalone`, or a IIIF manifest to import) */
  isStandalone: boolean;
  transparent: boolean;
}

export const parseViewerRequest = (params: QueryParams): ViewerRequest => {
  const quality = params.quality ?? 'low';
  const mode = params.mode ?? '';
  return {
    entityId: params.model ?? params.entity,
    compilationId: params.compilation,
    quality: isQualitySetting(quality) ? quality : undefined,
    mode: isMode(mode) ? mode : '',
    isStandalone: !!params.standalone || !!(params.manifest ?? params.document),
    transparent: !!params.transparent,
  };
};

/**
 * Login for the request: `required` for uploading, editing and annotating an entity or a
 * compilation, `optional` for annotating the default entity, otherwise none.
 */
export const requiredLogin = (request: ViewerRequest): 'required' | 'optional' | undefined => {
  const { mode, entityId, compilationId } = request;
  const loadsObject = !!entityId || !!compilationId;
  if (mode === 'upload' || mode === 'edit' || (mode === 'annotation' && loadsObject)) {
    return 'required';
  }
  if (mode === 'annotation') return 'optional';
  return undefined;
};

export type SidenavPanel = 'annotation' | 'settings' | 'compilationBrowser';

/** Which parts of the UI a mode shows when an entity, a compilation or the default is loaded. */
export interface ViewerLayout {
  showMenu: boolean;
  /** false: hide the sidenav; true: leave it as it is */
  keepSidenav: boolean;
  showAnnotationEditor: boolean;
  showSettingsEditor: boolean;
  /** Sidenav panel to open, if any */
  openPanel?: SidenavPanel;
}

export const viewerLayout = (mode: Mode, hasCompilation: boolean): ViewerLayout => {
  const isViewOnly = !mode || mode === 'open';
  const openPanel = ((): SidenavPanel | undefined => {
    switch (mode) {
      case 'annotation':
        return 'annotation';
      case 'edit':
      case 'explore':
      case 'upload':
        return 'settings';
      default:
        return hasCompilation ? 'compilationBrowser' : undefined;
    }
  })();
  return {
    showMenu: !!mode,
    keepSidenav: !isViewOnly || hasCompilation,
    showAnnotationEditor: !isViewOnly && (mode === 'annotation' || mode === 'upload'),
    showSettingsEditor: !isViewOnly,
    openPanel,
  };
};

const ANNOTATABLE_MEDIA_TYPES = ['image', 'entity', 'cloud', 'splat', 'model'];

export interface AnnotationContext {
  entity?: Pick<IEntity, '_id' | 'mediaType'>;
  isCompilationLoaded: boolean;
  isStandalone: boolean;
  isDefault: boolean;
  isFallback: boolean;
  showAnnotationEditor: boolean;
  mode: Mode;
  ownsEntity: boolean;
  ownsCompilation: boolean;
  hasCompilationAccess: boolean;
}

/**
 * Whether annotating is offered for the loaded entity: always in standalone mode; in a
 * compilation for its owner and users with access; otherwise for the entity's owner, and for the
 * default and fallback entities in annotation mode.
 */
export const isAnnotatingFeatured = (context: AnnotationContext): boolean => {
  const { entity, isCompilationLoaded, isFallback, showAnnotationEditor } = context;
  if (!entity) return false;
  if (context.isStandalone) return true;

  // TODO: Implement annotation for every type, then we don't need this check
  const isAnnotatable = ANNOTATABLE_MEDIA_TYPES.includes(entity.mediaType ?? '');
  const hideEditor = !showAnnotationEditor || !isAnnotatable || isFallback;
  const shouldHideEditor = !isAnnotatable || isFallback;
  const isEditorVisible = showAnnotationEditor && !isCompilationLoaded;
  if (hideEditor && shouldHideEditor && isEditorVisible) return false;

  if (isCompilationLoaded) return context.hasCompilationAccess || context.ownsCompilation;
  if ((context.isDefault || isFallback) && context.mode === 'annotation') return true;
  return context.ownsEntity;
};

export interface AnnotationAllowanceContext {
  isAnnotatingFeatured: boolean;
  isInUpload: boolean;
  isStandalone: boolean;
  isAuthenticated: boolean;
  sidenavMode: string;
}

/** Whether the user may annotate now: not while uploading; in standalone mode, or logged in with
 * the annotation panel open. */
export const hasAnnotationAllowance = (context: AnnotationAllowanceContext): boolean => {
  if (context.isInUpload || !context.isAnnotatingFeatured) return false;
  if (context.isStandalone) return true;
  return context.sidenavMode === 'annotation' && context.isAuthenticated;
};

const SETTINGS_KEYS: Array<keyof IEntitySettings> = [
  'preview',
  'cameraPositionInitial',
  'background',
  'lights',
  'rotation',
  'scale',
];

/** Whether the entity brings complete settings of its own. */
export const areSettingsSet = (entity: Pick<IEntity, 'settings'>) => {
  const { settings } = entity;
  return !SETTINGS_KEYS.some(
    key => !settings || settings[key] === undefined || (settings[key] as unknown) === '',
  );
};

/** Settings for an entity without complete settings of its own, by entity and media type. */
export const defaultSettingsFor = (entity: Pick<IEntity, '_id' | 'mediaType'>): IEntitySettings => {
  if (entity._id === 'default') return settingsKompakktLogo;
  if (entity._id === 'fallback') return settingsFallback;
  switch (entity.mediaType) {
    case 'audio':
      return settingsAudio;
    case 'video':
    case 'image':
      return settings2D;
    default:
      return settingsEntity;
  }
};
