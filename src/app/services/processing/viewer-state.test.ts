import { describe, expect, test } from 'bun:test';
import type { IEntitySettings } from '@kompakkt/common';
import {
  settings2D,
  settingsAudio,
  settingsEntity,
  settingsFallback,
  settingsKompakktLogo,
} from '../../../assets/settings/settings';
import {
  areSettingsSet,
  defaultSettingsFor,
  hasAnnotationAllowance,
  isAnnotatingFeatured,
  isQueryParams,
  parseViewerRequest,
  requiredLogin,
  viewerLayout,
  type AnnotationContext,
} from './viewer-state';

describe('parseViewerRequest', () => {
  test('reads entity, compilation, quality and mode', () => {
    expect(
      parseViewerRequest({ model: 'e1', compilation: 'c1', quality: 'high', mode: 'explore' }),
    ).toEqual({
      entityId: 'e1',
      compilationId: 'c1',
      quality: 'high',
      mode: 'explore',
      isStandalone: false,
      transparent: false,
    });
  });

  test('entity is an alias of model; quality defaults to low', () => {
    const request = parseViewerRequest({ entity: 'e2' });
    expect(request.entityId).toBe('e2');
    expect(request.quality).toBe('low');
    expect(request.mode).toBe('');
  });

  test('leaves out unknown quality and mode values', () => {
    const request = parseViewerRequest({ quality: 'ultra', mode: 'fly' });
    expect(request.quality).toBeUndefined();
    expect(request.mode).toBe('');
  });

  test('a manifest (or document) means standalone mode', () => {
    expect(parseViewerRequest({ manifest: 'https://x/m.json' }).isStandalone).toBe(true);
    expect(parseViewerRequest({ document: 'https://x/m.json' }).isStandalone).toBe(true);
    expect(parseViewerRequest({ standalone: 'true' }).isStandalone).toBe(true);
    expect(parseViewerRequest({ transparent: '1' }).transparent).toBe(true);
  });

  test('isQueryParams accepts objects only', () => {
    expect(isQueryParams({})).toBe(true);
    expect(isQueryParams([])).toBe(false);
    expect(isQueryParams(undefined)).toBe(false);
    expect(isQueryParams(null)).toBe(false);
  });
});

describe('requiredLogin', () => {
  const login = (mode: string, entityId?: string, compilationId?: string) =>
    requiredLogin({ ...parseViewerRequest({ mode }), entityId, compilationId });

  test('uploading and editing require a login', () => {
    expect(login('upload')).toBe('required');
    expect(login('edit', 'e1')).toBe('required');
  });

  test('annotating an entity or compilation requires a login, the default entity not', () => {
    expect(login('annotation', 'e1')).toBe('required');
    expect(login('annotation', undefined, 'c1')).toBe('required');
    expect(login('annotation')).toBe('optional');
  });

  test('viewing needs no login', () => {
    expect(login('')).toBeUndefined();
    expect(login('explore', 'e1')).toBeUndefined();
    expect(login('open', 'e1')).toBeUndefined();
  });
});

describe('viewerLayout', () => {
  test('without a mode only the scene is shown', () => {
    expect(viewerLayout('', false)).toEqual({
      showMenu: false,
      keepSidenav: false,
      showAnnotationEditor: false,
      showSettingsEditor: false,
      openPanel: undefined,
    });
  });

  test('a compilation keeps the sidenav and opens its browser', () => {
    expect(viewerLayout('open', true)).toEqual({
      showMenu: true,
      keepSidenav: true,
      showAnnotationEditor: false,
      showSettingsEditor: false,
      openPanel: 'compilationBrowser',
    });
  });

  test('annotation mode opens the annotation panel with both editors', () => {
    expect(viewerLayout('annotation', false)).toEqual({
      showMenu: true,
      keepSidenav: true,
      showAnnotationEditor: true,
      showSettingsEditor: true,
      openPanel: 'annotation',
    });
  });

  test('explore and edit open the settings without the annotation editor', () => {
    for (const mode of ['explore', 'edit'] as const) {
      const layout = viewerLayout(mode, false);
      expect(layout.openPanel).toBe('settings');
      expect(layout.showAnnotationEditor).toBe(false);
      expect(layout.showSettingsEditor).toBe(true);
    }
    expect(viewerLayout('upload', false).showAnnotationEditor).toBe(true);
  });
});

describe('isAnnotatingFeatured', () => {
  const context = (overrides: Partial<AnnotationContext> = {}): AnnotationContext => ({
    entity: { _id: 'e1', mediaType: 'model' },
    isCompilationLoaded: false,
    isStandalone: false,
    isDefault: false,
    isFallback: false,
    showAnnotationEditor: true,
    mode: 'annotation',
    ownsEntity: false,
    ownsCompilation: false,
    hasCompilationAccess: false,
    ...overrides,
  });

  test('nothing without an entity; always in standalone mode', () => {
    expect(isAnnotatingFeatured(context({ entity: undefined }))).toBe(false);
    expect(isAnnotatingFeatured(context({ isStandalone: true }))).toBe(true);
  });

  test('the owner of an entity may annotate, others not', () => {
    expect(isAnnotatingFeatured(context({ ownsEntity: true }))).toBe(true);
    expect(isAnnotatingFeatured(context())).toBe(false);
  });

  test('media types without annotation support are excluded while the editor is shown', () => {
    expect(
      isAnnotatingFeatured(
        context({ ownsEntity: true, entity: { _id: 'e1', mediaType: 'audio' } }),
      ),
    ).toBe(false);
  });

  test('the default entity can be annotated in annotation mode', () => {
    expect(isAnnotatingFeatured(context({ isDefault: true }))).toBe(true);
    expect(isAnnotatingFeatured(context({ isDefault: true, mode: 'explore' }))).toBe(false);
  });

  test('in a compilation, access or ownership of the compilation counts', () => {
    const inCompilation = { isCompilationLoaded: true, ownsEntity: true };
    expect(isAnnotatingFeatured(context(inCompilation))).toBe(false);
    expect(isAnnotatingFeatured(context({ ...inCompilation, hasCompilationAccess: true }))).toBe(
      true,
    );
    expect(isAnnotatingFeatured(context({ ...inCompilation, ownsCompilation: true }))).toBe(true);
  });
});

describe('hasAnnotationAllowance', () => {
  const base = {
    isAnnotatingFeatured: true,
    isInUpload: false,
    isStandalone: false,
    isAuthenticated: true,
    sidenavMode: 'annotation',
  };

  test('logged in with the annotation panel open', () => {
    expect(hasAnnotationAllowance(base)).toBe(true);
    expect(hasAnnotationAllowance({ ...base, isAuthenticated: false })).toBe(false);
    expect(hasAnnotationAllowance({ ...base, sidenavMode: 'settings' })).toBe(false);
  });

  test('standalone mode needs no login, uploading never allows it', () => {
    expect(
      hasAnnotationAllowance({
        ...base,
        isStandalone: true,
        isAuthenticated: false,
        sidenavMode: '',
      }),
    ).toBe(true);
    expect(hasAnnotationAllowance({ ...base, isInUpload: true })).toBe(false);
    expect(hasAnnotationAllowance({ ...base, isAnnotatingFeatured: false })).toBe(false);
  });
});

describe('settings', () => {
  test('areSettingsSet needs all main settings', () => {
    expect(areSettingsSet({ settings: settingsEntity })).toBe(true);
    const incomplete = { ...settingsEntity, preview: '' } as IEntitySettings;
    expect(areSettingsSet({ settings: incomplete })).toBe(false);
    expect(areSettingsSet({ settings: undefined as unknown as IEntitySettings })).toBe(false);
  });

  test('defaultSettingsFor picks by entity and media type', () => {
    expect(defaultSettingsFor({ _id: 'default', mediaType: 'model' })).toBe(settingsKompakktLogo);
    expect(defaultSettingsFor({ _id: 'fallback', mediaType: 'model' })).toBe(settingsFallback);
    expect(defaultSettingsFor({ _id: 'e1', mediaType: 'audio' })).toBe(settingsAudio);
    expect(defaultSettingsFor({ _id: 'e1', mediaType: 'video' })).toBe(settings2D);
    expect(defaultSettingsFor({ _id: 'e1', mediaType: 'image' })).toBe(settings2D);
    expect(defaultSettingsFor({ _id: 'e1', mediaType: 'cloud' })).toBe(settingsEntity);
  });
});
