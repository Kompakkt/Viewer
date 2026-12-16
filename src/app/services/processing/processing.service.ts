import { Injector, Service, computed, effect, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { AbstractMesh } from '@babylonjs/core';
import { ICompilation, IEntity, IEntitySettings, isCompilation, isEntity } from '@kompakkt/common';
import { environment } from 'src/environment';
import { defaultEntity, fallbackEntity } from '../../../assets/entities/entities';
import { minimalSettings } from '../../../assets/settings/settings';
import {
  areSettingsSet,
  defaultSettingsFor,
  hasAnnotationAllowance,
  isAnnotatingFeatured,
  isQueryParams,
  parseViewerRequest,
  requiredLogin,
  viewerLayout,
  type Mode,
  type QualitySetting,
} from './viewer-state';
import { BabylonService } from '../babylon/babylon.service';
import { LoadingScreenService } from '../babylon/loadingscreen';
import { BackendService } from '../backend/backend.service';
import { MessageService } from '../message/message.service';
import { OverlayService } from '../overlay/overlay.service';
import { UserdataService } from '../userdata/userdata.service';
import { Params } from '@angular/router';
import { StandaloneService } from '../standalone/standalone.service';

@Service()
export class ProcessingService {
  private backend: BackendService = inject(BackendService);
  private message: MessageService = inject(MessageService);
  private overlay: OverlayService = inject(OverlayService);
  public babylon: BabylonService = inject(BabylonService);
  private loadingScreen: LoadingScreenService = inject(LoadingScreenService);
  private userdata: UserdataService = inject(UserdataService);
  private dialog: MatDialog = inject(MatDialog);
  #injector = inject(Injector);

  public entity = signal<IEntity | undefined>(undefined);
  public meshes = signal<AbstractMesh[]>([]);
  public compilation = signal<ICompilation | undefined>(undefined);
  public compilationEntities = computed(() => {
    const compilation = this.compilation();
    return (Object.values(compilation?.entities ?? {}) ?? []).filter(isEntity);
  });

  public mode = signal<Mode>('');
  public localSettings = signal<IEntitySettings>(minimalSettings);
  public serverSettings = signal<IEntitySettings>(minimalSettings);
  public settings = computed(() => ({
    localSettings: this.localSettings(),
    serverSettings: this.serverSettings(),
  }));
  public quality = signal<QualitySetting>('low');

  public mediaType = computed(() => this.entity()?.mediaType);
  public isInUpload = computed(() => {
    const entity = this.entity();
    if (!entity) return false;
    return !areSettingsSet(entity);
  });
  public hasMeshSettings = computed(() => {
    const mediaType = this.mediaType();
    if (!mediaType) return false;
    return ['model', 'entity', 'cloud', 'splat', 'image'].includes(mediaType);
  });

  public isDefaultEntity = computed(() => this.entity()?._id === 'default');
  public isFallbackEntity = computed(() => this.entity()?._id === 'fallback');
  public isStandalone = computed(() => this.entity()?._id === 'standalone_entity');

  public showMenu = signal(true);
  public showSidenav = signal(true);
  public showAnnotationEditor = signal(true);
  public showSettingsEditor = signal(true);

  public showAnimationEditor = computed(() => {
    const container = this.babylon.containers.entity();
    const entity = this.entity();
    return (
      (container?.animationGroups.length ?? 0) > 0 &&
      (entity?.mediaType === 'entity' || entity?.mediaType === 'model') &&
      entity?._id !== 'default'
    );
  });

  public bootstrapped = signal(false);

  isOwner = computed(() => {
    const entity = this.entity();
    const compilation = this.compilation();
    const ofEntity = this.userdata.doesUserOwn(entity);
    const ofCompilation = this.userdata.doesUserOwn(compilation);
    return { ofEntity, ofCompilation };
  });

  doesUserHaveCompilationAccess = computed(() => {
    const compilation = this.compilation();
    if (!compilation) return false;
    return this.userdata.doesUserHaveAccess(compilation);
  });

  isAnnotatingFeatured = computed(() => {
    // Re-trigger on authentication state change
    this.userdata.isAuthenticated();
    const isOwner = this.isOwner();
    return isAnnotatingFeatured({
      entity: this.entity(),
      isCompilationLoaded: this.compilation() !== undefined,
      isStandalone: this.isStandalone(),
      isDefault: this.isDefaultEntity(),
      isFallback: this.isFallbackEntity(),
      showAnnotationEditor: this.showAnnotationEditor(),
      mode: this.mode(),
      ownsEntity: isOwner.ofEntity,
      ownsCompilation: isOwner.ofCompilation,
      hasCompilationAccess: this.doesUserHaveCompilationAccess(),
    });
  });

  hasAnnotationAllowance = computed(() =>
    hasAnnotationAllowance({
      isAnnotatingFeatured: this.isAnnotatingFeatured(),
      isInUpload: this.isInUpload(),
      isStandalone: this.isStandalone(),
      isAuthenticated: this.userdata.isAuthenticated(),
      sidenavMode: this.overlay.sidenav().mode,
    }),
  );

  state = computed(() => {
    return {
      entity: this.entity(),
      settings: this.settings().localSettings,
      meshes: this.meshes(),
      compilation: this.compilation(),
    };
  });

  constructor() {
    effect(() => {
      const entity = this.entity();
      const isDefault = this.isDefaultEntity();
      if (!entity) return;
      this.handleEntitySettings(entity);
      if (isDefault) this.babylon.setOrbitGizmoVisible(false);
    });
  }

  private handleEntitySettings(entity: IEntity) {
    const settings = areSettingsSet(entity) ? entity.settings : defaultSettingsFor(entity);
    this.localSettings.set(settings);
    this.serverSettings.set(settings);
  }

  public updateEntityQuality(quality: QualitySetting) {
    this.quality.set(quality);
  }

  public updateActiveEntity(entity: IEntity | undefined, meshes: AbstractMesh[]) {
    console.log('New loaded Entity:', { entity, meshes });
    this.entity.set(entity);

    const isPickableMode = ['upload', 'annotation'].includes(this.mode());
    meshes.forEach(mesh => {
      mesh.isPickable = isPickableMode;
    });
    this.babylon
      .getScene()
      .getMeshesByTags('videoPlane')
      .forEach(mesh => {
        mesh.renderingGroupId = 3;
      });
    this.meshes.set(meshes);
    this.babylon.resize();
  }

  public async bootstrap(params: Params) {
    if (!isQueryParams(params)) {
      throw new Error('Invalid query params');
    }
    const request = parseViewerRequest(params);
    if (request.quality) this.updateEntityQuality(request.quality);
    this.mode.set(request.mode);

    // Injected lazily: StandaloneService itself depends on this service.
    if (request.isStandalone) {
      await this.#injector.get(StandaloneService).load(params);
      // An imported IIIF manifest is laid out by its mode, too (e.g. `mode=annotation` shows the
      // annotation editor with the IIIF export); a standalone model sets its own layout, and the
      // demo mode keeps its plain view (its import panel offers the export).
      const isManifest = !!(params['manifest'] ?? params['document']);
      if (isManifest && request.mode && request.mode !== 'iiif-demo') {
        this.#applyLayout(request.mode, false);
      }
      return;
    }

    if (request.transparent) this.babylon.isTransparent.set(true);

    // Demo mode: no entity is loaded; the IIIF import dialog is the starting point.
    if (request.mode === 'iiif-demo') {
      this.showMenu.set(false);
      this.showSidenav.set(false);
      this.showAnnotationEditor.set(false);
      this.showSettingsEditor.set(false);
      this.loadingScreen.hide();
      this.bootstrapped.set(true);
      return;
    }

    const login = requiredLogin(request);
    if (login) await this.userdata.userAuthentication(login === 'required');

    const { entityId, compilationId } = request;
    if (entityId || compilationId) {
      void this.fetchAndLoad(entityId, compilationId);
    } else {
      void this.loadDefaultEntityData();
    }

    this.#applyLayout(request.mode, !!compilationId);
    this.bootstrapped.set(true);
  }

  /** Shows the menu, sidenav panel and editors of the mode (see viewerLayout). */
  #applyLayout(mode: Mode, hasCompilation: boolean) {
    const layout = viewerLayout(mode, hasCompilation);
    this.showMenu.set(layout.showMenu);
    if (!layout.keepSidenav) this.showSidenav.set(false);
    this.showAnnotationEditor.set(layout.showAnnotationEditor);
    this.showSettingsEditor.set(layout.showSettingsEditor);
    if (layout.openPanel) this.overlay.toggleSidenav(layout.openPanel, true);
  }

  public async loadDefaultEntityData() {
    this.updateEntityQuality('low');
    return this.loadEntity(defaultEntity as IEntity, '').then(meshes => {
      if (!meshes) return;
      const queryParams = new URLSearchParams(location.search);
      if (queryParams.get('transparent')) {
        this.babylon.addDefaultShadowGenerator(meshes);
      }
    });
  }

  public async loadFallbackEntity() {
    this.updateEntityQuality('low');
    return this.loadEntity(fallbackEntity as IEntity, '');
  }

  public async fetchAndLoad(entityId?: string | null, compilationId?: string | null) {
    if (entityId && !compilationId) {
      return this.fetchEntityData(entityId);
    }
    if (compilationId) {
      return this.fetchCompilationData(compilationId, entityId ? entityId : undefined);
    }
  }

  private async fetchCompilationData(id: string, specifiedEntity?: string) {
    try {
      let compilation = await this.backend.getCompilation(id);
      let serverVerifiedAccess = false;

      if (!compilation) {
        // The server hides offline (restricted) compilations from users without
        // access, indistinguishable from a missing compilation; authenticate and
        // retry, letting the server decide whether the user may see it.
        const auth = await this.userdata.userAuthentication(true);
        if (!auth) {
          this.message.error('You need to be logged in to access this collection.');
          throw new Error('User authentication failed');
        }
        compilation = await this.backend.getCompilation(id);
        if (!compilation) {
          this.message.error('Sorry, you are not allowed to load this collection.');
          throw new Error('User does not have access to this compilation');
        }
        serverVerifiedAccess = true;
      }

      const isRestricted = typeof compilation.online === 'boolean' && !compilation.online;
      if (isRestricted && !serverVerifiedAccess) {
        const auth = await this.userdata.userAuthentication(true);
        if (!auth) {
          this.message.error('You need to be logged in to access this collection.');
          throw new Error('User authentication failed');
        }
        if (!(await this.userdata.verifyOwnership(compilation))) {
          if (!this.userdata.doesUserHaveAccess(compilation)) {
            this.message.error('Sorry, you are not allowed to load this collection.');
            throw new Error('User does not have access to this compilation');
          }
        }
      }

      if (!isCompilation(compilation)) {
        throw new Error('Compilation is not valid');
      }
      this.compilation.set(compilation);
      return await this.fetchEntityDataAfterCollection(compilation, specifiedEntity);
    } catch (error) {
      this.message.error('Error loading collection.');
      console.error(error);
      return this.loadFallbackEntity();
    }
  }

  private async fetchEntityDataAfterCollection(
    compilation: ICompilation,
    specifiedEntity?: string,
  ) {
    const specified = specifiedEntity && compilation.entities[specifiedEntity.toString()];
    const entityToLoad = isEntity(specified)
      ? specified
      : Object.values(compilation.entities).at(0);
    if (isEntity(entityToLoad)) return this.fetchEntityData(entityToLoad._id);
  }

  public async fetchEntityData(query: string) {
    try {
      let entity = await this.backend.getEntity(query);
      let serverVerifiedAccess = false;

      if (!entity) {
        // The server hides offline (restricted) entities from users without
        // access, indistinguishable from a missing entity; authenticate and
        // retry, letting the server decide whether the user may see it.
        const auth = await this.userdata.userAuthentication(true);
        if (!auth) {
          this.message.error('You need to be logged in to access this entity.');
          throw new Error('User authentication failed');
        }
        entity = await this.backend.getEntity(query);
        if (!entity) {
          this.message.error('Sorry, you are not allowed to load this object.');
          throw new Error('User does not have access to this entity');
        }
        serverVerifiedAccess = true;
      }

      console.log('Received this Entity:', entity);

      // Force load the entity via query parameter, skipping any checks below.
      // Behaviour can be undefined this way, but was needed for:
      // https://gitlab.com/nfdi4culture/ta1-data-enrichment/kompakkt-viewer/-/issues/22
      const queryParams = new URLSearchParams(location.search);
      const entries = Object.fromEntries(queryParams.entries()) as { force?: string };

      if (entries.force) {
        console.log('Force loading entity');
        return await this.loadEntity(entity);
      }

      // Check if this is an external file
      // This can fail if the external file is not available or not reachable
      const isExternal =
        'externalFile' in entity &&
        typeof entity.externalFile === 'string' &&
        entity.externalFile.length > 0;
      if (isExternal) {
        console.log('Loading external file');
        return await this.loadEntity(entity);
      }

      // Check if access is otherwise restricted
      const isRestricted = !entity.finished || !entity.online;
      console.log('Are access to this entity restricted', isRestricted);

      if (isRestricted && !serverVerifiedAccess) {
        const auth = await this.userdata.userAuthentication(true);
        if (!auth) {
          this.message.error('You need to be logged in to access this entity.');
          throw new Error('User authentication failed');
        }
        if (!(await this.userdata.verifyOwnership(entity))) {
          if (!this.userdata.doesUserHaveAccess(entity)) {
            this.message.error('Sorry, you are not allowed to load this object.');
            throw new Error('User does not have access to this entity');
          }
        }
      }

      return await this.loadEntity(entity);
    } catch (error) {
      console.error(error);
      return this.loadFallbackEntity();
    }
  }

  private loadedBaseUrl?: string;

  public resolveEntityModelUrl(entity: IEntity, overrideUrl?: string): string | undefined {
    const baseURL = overrideUrl ?? this.loadedBaseUrl ?? environment.server_url;
    const path: string | undefined = entity.externalFile ?? entity.processed?.[this.quality()];
    if (!path) return undefined;
    return path.includes('http') || path.includes('https') ? path : `${baseURL}${path}`;
  }

  public async loadEntity(
    newEntity: IEntity,
    overrideUrl?: string,
  ): Promise<AbstractMesh[] | undefined> {
    const mode = this.mode();
    const baseURL = overrideUrl ?? environment.server_url;
    if (this.loadingScreen.isLoading() || !newEntity.processed || !newEntity.mediaType) {
      return;
    }

    if (newEntity.dataSource.isExternal) {
      this.entity.set(newEntity);
      return this.loadFallbackEntity();
    }

    const { mediaType } = newEntity;

    if (this.isInUpload() && (mode !== 'upload' || newEntity.finished)) {
      this.localSettings.set(minimalSettings);
      this.serverSettings.set(minimalSettings);
      this.message.error('Object has no settings and cannot be loaded');
      return this.loadFallbackEntity();
    }
    // cases: entity, image, audio, video, text
    this.loadedBaseUrl = baseURL;
    const url = this.resolveEntityModelUrl(newEntity, baseURL) ?? '';
    const isDefault = newEntity._id === 'default';

    this.loadingScreen.show();
    return this.babylon
      .loadEntity(true, url, mediaType, isDefault)
      .then(meshes => {
        this.updateActiveEntity(newEntity, meshes);
        return meshes;
      })
      .catch(error => {
        console.error('Failed to load entity from server', error);
        this.message.error('Failed to load entity from server');
        return this.loadFallbackEntity();
      });
  }
}
