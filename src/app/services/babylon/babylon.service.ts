/* tslint:disable:max-line-length */
import {
  ElementRef,
  EnvironmentInjector,
  Service,
  ViewContainerRef,
  createComponent,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  ArcRotateCamera,
  Camera,
  Color4,
  CubeTexture,
  Engine,
  FxaaPostProcess,
  ImageProcessingConfiguration,
  Layer,
  Mesh,
  PostProcess,
  PBRMaterial,
  Scene,
  SharpenPostProcess,
  Tools,
  UniversalCamera,
  Vector3,
  ISceneLoaderAsyncResult,
  AbstractMesh,
  WebGPUEngine,
  AxesViewer,
  CreateGround,
  RegisterSceneLoaderPlugin,
  ISceneLoaderProgressEvent,
  StandardMaterial,
  Color3,
  DirectionalLight,
  ShadowGenerator,
  Observable,
} from '@babylonjs/core';
// tslint:disable-next-line:no-import-side-effect
import '@babylonjs/loaders';
import { DracoDecoder } from '@babylonjs/core';
import { RenderCanvasComponent } from '../../components/render-canvas/render-canvas.component';
import { CameraHandlerService } from './camera-handler.service';
import { AudioEngineService } from '../audio/audio-engine.service';
import { IAudioContainer, IImageContainer, IVideoContainer } from './container.interfaces';
import {
  load3DEntity,
  loadAudio,
  loadImage,
  loadPointCloud,
  loadSplat,
  loadVideo,
} from './strategies/loading-strategies';
import { beforeAudioRender } from './strategies/render-strategies';
import { EptImporter } from './importers/ept/ept-importer';
import { CopcImporter } from './importers/copc/copc-importer';
import { LoadingScreenService } from './loadingscreen';
import type { InspectorToken } from '@babylonjs/inspector';
import { createOrbitGizmo } from './orbit-gizmo';
import { SKYBOX_PRESETS } from './skyboxes';

RegisterSceneLoaderPlugin(new CopcImporter());
RegisterSceneLoaderPlugin(new EptImporter());

// Self-hosted Draco decoder (src/assets/draco); absolute URLs required since the wrapper is importScripts'd inside a blob worker.
const dracoAssetsUrl = new URL('assets/draco/', document.baseURI).href;
DracoDecoder.DefaultConfiguration = {
  wasmUrl: new URL('draco_wasm_wrapper_gltf.js', dracoAssetsUrl).href,
  wasmBinaryUrl: new URL('draco_decoder_gltf.wasm', dracoAssetsUrl).href,
  fallbackUrl: new URL('draco_decoder_gltf.js', dracoAssetsUrl).href,
};

type RGBA = { r: number; b: number; g: number; a: number };

@Service()
export class BabylonService {
  private environmentInjector = inject(EnvironmentInjector);
  private loadingScreen = inject(LoadingScreenService);
  private cameraHandler = inject(CameraHandlerService);
  #audioEngine = inject(AudioEngineService);

  // Create instances of RenderCanvasComponent, which will be injected into SceneComponent
  // One for the main canvas, and one for the OrbitGizmo
  // Getters for quick-access to main canvas element and ref
  private canvasRefs = {
    main: createComponent(RenderCanvasComponent, { environmentInjector: this.environmentInjector }),
    gizmo: createComponent(RenderCanvasComponent, {
      environmentInjector: this.environmentInjector,
    }),
  };
  get canvasRef() {
    return this.canvasRefs.main;
  }
  private canvases = {
    main: (this.canvasRefs.main.location as ElementRef<HTMLElement>).nativeElement.childNodes.item(
      0,
    ) as HTMLCanvasElement,
    gizmo: (
      this.canvasRefs.gizmo.location as ElementRef<HTMLElement>
    ).nativeElement.childNodes.item(0) as HTMLCanvasElement,
  };
  get canvas() {
    return this.canvases.main;
  }

  private engines: Record<string, Engine> = {};
  get engine() {
    return this.engines.main as Engine;
  }
  set engine(engine: Engine) {
    this.engines.main = engine;
  }

  private scenes: Record<string, Scene> = {};
  get scene() {
    return this.scenes.main as Scene;
  }
  set scene(scene: Scene) {
    this.scenes.main = scene;
  }

  private effects: PostProcess[] = [];

  public containers = {
    video: signal<IVideoContainer | undefined>(undefined),
    audio: signal<IAudioContainer | undefined>(undefined),
    image: signal<IImageContainer | undefined>(undefined),
    entity: signal<ISceneLoaderAsyncResult | undefined>(undefined),
  };

  audioEffectRef = effect(onCleanup => {
    const audio = this.containers.audio();
    if (!audio) return;
    // Named so clearScene can unregister it by callback name
    const renderAudio = () => beforeAudioRender(audio);
    this.scene.registerBeforeRender(renderAudio);
    onCleanup(() => this.scene.unregisterBeforeRender(renderAudio));
  });

  public cameraManager = {
    getActiveCamera: () => this.getActiveCamera(),
    moveActiveCameraToPosition: (position: Vector3) =>
      this.cameraHandler.smoothCameraTransition({
        camera: this.getActiveCamera(),
        scene: this.scene,
        position,
      }),
    resetCamera: () => {
      const camera = this.cameraManager.setCameraType<ArcRotateCamera>('ArcRotateCamera');
      const { alpha, beta, radius, target } = this.cameraHandler.cameraDefaults();
      this.cameraHandler.smoothCameraTransitionFromSpherical({
        camera,
        scene: this.scene,
        alpha,
        beta,
        radius,
        target,
      });
    },
    getInitialPosition: () => ({
      cameraType: 'arcRotateCam',
      position: {
        x: this.getActiveCamera().alpha,
        y: this.getActiveCamera().beta,
        z: this.getActiveCamera().radius,
      },
      target: {
        x: this.getActiveCamera().target.x,
        y: this.getActiveCamera().target.y,
        z: this.getActiveCamera().target.z,
      },
    }),
    smoothCameraTransition: (
      ...params: Parameters<typeof this.cameraHandler.smoothCameraTransition>
    ) => this.cameraHandler.smoothCameraTransition(...params),
    smoothCameraTransitionFromSpherical: (
      ...params: Parameters<typeof this.cameraHandler.smoothCameraTransitionFromSpherical>
    ) => this.cameraHandler.smoothCameraTransitionFromSpherical(...params),
    setActiveCameraTarget: (target: Vector3, speed?: number) =>
      this.cameraHandler.smoothCameraTransition(
        {
          camera: this.getActiveCamera(),
          scene: this.scene,
          target,
        },
        speed,
      ),
    setUpActiveCamera: (maxSize: number, mediaType: string) =>
      this.cameraHandler.setupCamera(this.getActiveCamera(), maxSize, mediaType),
    setCameraType: <T extends ArcRotateCamera | UniversalCamera>(
      type: 'ArcRotateCamera' | 'UniversalCamera',
    ) => {
      const cameras = this.scene.cameras;
      const currentType = this.cameraManager.cameraType();
      if (type === currentType) return this.scene.activeCamera as T;
      this.cameraManager.cameraType.set(type);

      const rotateCamera = cameras.find(
        camera => camera instanceof ArcRotateCamera,
      )! as ArcRotateCamera;
      const universalCamera = cameras.find(
        camera => camera instanceof UniversalCamera,
      )! as UniversalCamera;

      const { alpha, beta, radius, target } = this.cameraHandler.cameraDefaults();
      if (type === 'UniversalCamera') {
        universalCamera.position = rotateCamera.position.clone();
        universalCamera.setTarget(target);
        this.scene.activeCamera = universalCamera;
      } else {
        rotateCamera.position = universalCamera.position.clone();
        this.scene.activeCamera = rotateCamera;
        this.cameraHandler.smoothCameraTransitionFromSpherical({
          camera: rotateCamera,
          scene: this.scene,
          alpha,
          beta,
          radius,
          target,
        });
      }
      return this.scene.activeCamera as T;
    },
    cameraSpeed: signal(1.0),
    cameraType: signal<'ArcRotateCamera' | 'UniversalCamera'>('ArcRotateCamera'),
  };

  public background = signal<{ url: string; layer: Layer | undefined }>({
    url: 'assets/textures/backgrounds/darkgrey.jpg',
    layer: undefined,
  });

  isTransparent = signal(!!new URLSearchParams(location.search).get('transparent'));

  constructor() {
    this.canvas.id = 'renderCanvas';

    this.engine = new Engine(this.canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
    });
    // TODO: Should this be configurable? Theres no good way to detect the users actual refresh rate.
    // 144Hz is an estimate based on market share research for common high refresh-rate monitors.
    this.engine.maxFPS = 144;

    this.scene = new Scene(this.engine);
    this.#audioEngine.followCamera(this.scene);
    this.scene.createDefaultEnvironment(
      this.isTransparent()
        ? {
            createGround: false,
            createSkybox: false,
          }
        : {},
    );
    this.scene.environmentIntensity = 1;

    // Add default camera
    this.scene.addCamera(this.cameraHandler.createDefaultCamera(this.scene, this.canvas));
    this.scene.addCamera(this.cameraHandler.createUniversalCamera(this.scene));

    const fxaa = new FxaaPostProcess('fxaa', 1.0, this.getActiveCamera());
    fxaa.samples = 16;

    const sharpen = new SharpenPostProcess('sharpen', 1.0, this.getActiveCamera());
    sharpen.edgeAmount = 0.25;

    // TODO: Adjust with sliders or embed in entitySettings
    this.scene.imageProcessingConfiguration.exposure = 1;
    this.scene.imageProcessingConfiguration.contrast = 1;
    this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
    this.scene.imageProcessingConfiguration.toneMappingType =
      ImageProcessingConfiguration.TONEMAPPING_STANDARD;

    this.effects.push(fxaa, sharpen);
    console.log('Effects applied', this.effects);

    this.scene.onBeforeRenderObservable.add(() => {
      const camera = this.getActiveCamera();
      if (!camera) return;
      const cameraSpeed = this.cameraManager.cameraSpeed();
      camera.panningSensibility = 1000 / (cameraSpeed * Math.min(Math.max(camera.radius, 1), 10));
      camera.wheelDeltaPercentage = cameraSpeed * 0.01;
      camera.speed = cameraSpeed;
    });

    const orbitGizmoResult = this.initializeOrbitGizmo();

    this.engine.runRenderLoop(() => {
      this.scene.render();
      orbitGizmoResult.render();
    });

    // Global - for debugging
    (window as any)['enableInspector'] = (name?: string) => this.enableInspector(name);
    (window as any)['disableInspector'] = (name?: string) => this.disableInspector(name);
    (window as any)['scene'] = (name?: string) => this.getScene(name);
  }

  private inspectorTokens: Record<string, InspectorToken> = {};
  // The inspector is a large debugging tool, so it is only loaded when it is first opened.
  public async enableInspector(name = 'main') {
    if (this.inspectorTokens[name]) return;
    const scene = this.scenes[name];
    if (!scene) {
      console.warn(`No scene found with name ${name}`);
      return;
    }
    const { ShowInspector } = await import('@babylonjs/inspector');
    if (this.inspectorTokens[name]) return;
    this.inspectorTokens[name] = ShowInspector(scene);
  }

  public disableInspector(name = 'main') {
    const token = this.inspectorTokens[name];
    if (token) {
      void token.dispose();
      delete this.inspectorTokens[name];
    }
  }

  private initializeOrbitGizmo() {
    const { render, scene, engine } = createOrbitGizmo({
      canvas: this.canvases.gizmo,
      getArcRotateCamera: () => this.getActiveCamera(),
      mainEngine: this.engine,
      cameraHandler: this.cameraHandler,
    });
    this.engines.gizmo = engine;
    this.scenes.gizmo = scene;
    return { render, scene, engine };
  }

  private defaultShadowVariables = {
    groundDiffuseColor: new Color3(0.45, 0.45, 0.45),
    groundSpecularColor: new Color3(0, 0, 0),
    groundSpecularPower: 64,
    groundEmissiveColor: new Color3(0.0, 0.0, 0.0),
    groundAlpha: 0.3,
    sceneClearColor: new Color4(0.3345, 0.3345, 0.3345, 1),
  };
  /**
   * Adds a default shadow generator to the scene with a directional light and a ground plane to receive shadows.
   * Intended to be used on the home page with the default model.
   */
  public addDefaultShadowGenerator(meshes: AbstractMesh[]) {
    const ground = CreateGround(
      'shadowGround',
      { width: 50000, height: 50000, subdivisions: 1 },
      this.scene,
    );
    ground.setAbsolutePosition(new Vector3(20, 0, 20));

    const mat = new StandardMaterial('shadowGroundMat', this.scene);
    mat.diffuseColor = this.defaultShadowVariables.groundDiffuseColor;
    mat.specularColor = this.defaultShadowVariables.groundSpecularColor;
    mat.specularPower = this.defaultShadowVariables.groundSpecularPower;
    mat.emissiveColor = this.defaultShadowVariables.groundEmissiveColor;
    mat.alpha = this.defaultShadowVariables.groundAlpha;
    mat.transparencyMode = StandardMaterial.MATERIAL_ALPHATESTANDBLEND;
    ground.material = mat;
    ground.receiveShadows = true;
    const light = new DirectionalLight('dirLight', new Vector3(-0.05, -0.75, -0.66), this.scene);
    light.intensity = 1;
    light.position = new Vector3(20, 120, 20);
    light.autoUpdateExtends = true;
    light.autoCalcShadowZBounds = true;
    const shadowGenerator = new ShadowGenerator(1024, light);
    shadowGenerator.darkness = 0;
    shadowGenerator.usePoissonSampling = true;

    for (const mesh of meshes) {
      if (mesh.name === '__root__') continue;
      if (mesh === ground) continue;
      shadowGenerator.addShadowCaster(mesh);
    }

    return shadowGenerator;
  }

  public getScene(name = 'main'): Scene {
    return this.scenes[name];
  }

  public attachCanvas(viewContainerRef: ViewContainerRef) {
    for (const canvasRef of Object.values(this.canvasRefs)) {
      if (!canvasRef.hostView.destroyed) {
        viewContainerRef.insert(canvasRef.hostView);
      }
    }
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  public getActiveCamera() {
    if (!this.scene.activeCamera) {
      const firstCamera = this.scene.cameras.at(0);
      if (firstCamera) this.scene.activeCamera = firstCamera;
      else throw new Error('Scene has no camera');
    }
    return this.scene.activeCamera as ArcRotateCamera;
  }

  public resize(): void {
    for (const engine of Object.values(this.engines)) {
      engine.resize();
    }
    for (const [name, scene] of Object.entries(this.scenes)) {
      const canvas = this.canvases[name as keyof typeof this.canvases];
      if (!canvas) {
        throw new Error(`No canvas found for scene ${name}`);
      }
      scene.cameras.forEach(camera => camera.attachControl(canvas, false));
    }
  }

  public setOrbitGizmoVisible(visible: boolean): void {
    this.canvases.gizmo.style.setProperty('display', visible ? 'block' : 'none');
  }

  public getEngine(): Engine {
    return this.engine;
  }

  public setBackgroundImage(setBackground: boolean): void {
    const background = this.background();
    background.layer?.dispose();
    if (setBackground && !this.isTransparent()) {
      const layer = new Layer('background', background.url, this.scene, true);
      layer.alphaBlendingMode = Engine.ALPHA_ADD;
      layer.isBackground = true;
      this.background.set({ ...background, layer });
    }
  }

  public setBackgroundColor(color: RGBA): void {
    const queryParams = new URLSearchParams(location.search);
    if (queryParams.get('transparent')) {
      this.scene.clearColor = this.defaultShadowVariables.sceneClearColor;
      return;
    }

    this.scene.clearColor = this.isTransparent()
      ? new Color4(0, 0, 0, 0)
      : new Color4(color.r / 255, color.g / 255, color.b / 255, color.a);
  }

  private skyboxMesh: Mesh | undefined;
  private skyboxTexture: CubeTexture | undefined;
  private appliedSkybox: string | null | undefined = undefined;
  private originalEnvironmentTexture: Scene['environmentTexture'] | undefined = undefined;

  public setSkybox(skybox: { preset?: string; url?: string; microSurface: number } | null): void {
    if (this.isTransparent()) return;

    // The default environment skybox must never compete with ours or the plain background color
    const defaultEnvironmentSkybox = this.scene.getMeshByName('BackgroundSkybox');
    if (defaultEnvironmentSkybox) defaultEnvironmentSkybox.setEnabled(false);

    if (this.originalEnvironmentTexture === undefined) {
      this.originalEnvironmentTexture = this.scene.environmentTexture;
    }

    // Only the preset/url determines the texture; microSurface is updated live on the material
    const signature = skybox
      ? skybox.preset
        ? `assets/skyboxes/${skybox.preset}.env`
        : skybox.url!
      : null;
    const textureChanged =
      this.appliedSkybox !== signature || !this.skyboxMesh || this.skyboxMesh.isDisposed();
    this.appliedSkybox = signature;

    if (textureChanged) {
      this.skyboxMesh?.dispose(false, true);
      this.skyboxMesh = undefined;
      this.skyboxTexture?.dispose();
      this.skyboxTexture = undefined;
    }

    if (!skybox) {
      this.scene.environmentTexture = this.originalEnvironmentTexture;
      return;
    }

    if (textureChanged) {
      // Loading a locally-previewed skybox relies on a blob: URL, which has no
      // file extension for Babylon to detect, so the env loader is forced
      const texture = CubeTexture.CreateFromPrefilteredData(signature!, this.scene, '.env');
      texture.rotationY = SKYBOX_PRESETS.find(preset => preset.id === skybox.preset)?.rotation ?? 0;
      this.skyboxTexture = texture;

      // Same texture drives the visible backdrop and the PBR environment (IBL), like the Babylon sandbox
      this.scene.environmentTexture = texture;
      // PBRMaterial skybox, cloned from the environment texture - renders the prefiltered mip chain
      // correctly and keeps reflections view-dependent (matches the Babylon sandbox)
      this.skyboxMesh =
        this.scene.createDefaultSkybox(texture, true, 1000, 1 - skybox.microSurface, false) ??
        undefined;
    } else {
      const material = this.skyboxMesh?.material;
      if (material instanceof PBRMaterial) material.microSurface = skybox.microSurface;
    }
  }

  public hideMesh(tag: string, visibility: boolean) {
    this.scene.getMeshesByTags(tag, mesh => (mesh.isVisible = visibility));
  }

  public hideBackgroundHelpers() {
    const names = ['BackgroundPlane', 'BackgroundSkybox'];
    this.scene.meshes.filter(m => names.includes(m.name)).forEach(m => (m.isVisible = false));
  }

  /** Notified when the scene is cleared, before the meshes go: for what else the loaded scene owns. */
  public readonly onClearSceneObservable = new Observable<void>();

  public clearScene() {
    this.onClearSceneObservable.notifyObservers();
    // Audio & Video, before the meshes so the spectrogram can dispose its own plane
    const audio = this.containers.audio();
    const video = this.containers.video();
    if (audio) {
      audio.clip.dispose();
      audio.spectrogram.dispose();
    }
    if (video) {
      video.video.pause();
      video.video.remove();
    }
    // Nothing may keep using the disposed clip or the removed video element
    this.containers.audio.set(undefined);
    this.containers.video.set(undefined);
    // Meshes
    this.scene.meshes.forEach(mesh => mesh.dispose());
    this.scene.meshes = [];
    // Lights
    this.scene.lights.forEach(light => light.dispose());
    this.scene.lights = [];
    // Animations of the loaded models (they would keep animating the disposed meshes' nodes)
    [...this.scene.animationGroups].forEach(group => group.dispose());
    // Unregister renderers
    const preObservers = this.scene.onBeforeRenderObservable['_observers'];
    const postObservers = this.scene.onAfterRenderObservable['_observers'];
    // The render callbacks have names which we can check
    const unregisterObservers = ['renderAudio', 'renderVideo'];
    for (const observer of preObservers) {
      if (unregisterObservers.includes(observer.callback.name)) {
        this.scene.unregisterBeforeRender(observer.callback);
      }
    }
    for (const observer of postObservers) {
      if (unregisterObservers.includes(observer.callback.name)) {
        this.scene.unregisterAfterRender(observer.callback);
      }
    }
  }

  public updateLoadingText(progressEvent: ISceneLoaderProgressEvent) {
    if (progressEvent.lengthComputable) {
      const percent = (progressEvent.loaded / progressEvent.total) * 100;
      const roundedPercent = Math.round(percent * 100) / 100;
      this.loadingScreen.updateLoadingPercentage(roundedPercent);
    }
  }

  public async loadEntity(
    clearScene: boolean,
    rootUrl: string,
    mediaType = 'model',
    isDefault?: boolean,
  ): Promise<AbstractMesh[]> {
    this.resize();
    if (clearScene) this.clearScene();

    switch (mediaType) {
      case 'audio':
        return loadAudio(rootUrl, this.scene, this.#audioEngine.get(), () =>
          this.#audioEngine.sampleRate(),
        ).then(({ container, meshes }) => {
          this.containers.audio.set(container);
          return meshes;
        });
      case 'video':
        return loadVideo(rootUrl, this.scene).then(result => {
          this.containers.video.set(result);
          return [result.plane];
        });
      case 'image':
        return loadImage(rootUrl, this.scene, isDefault).then(result => {
          this.containers.image.set(result);
          return [result.plane];
        });
      case 'cloud':
        return loadPointCloud(rootUrl, this.scene).then(result => {
          this.containers.entity.set(result);
          return result.meshes;
        });
      case 'splat':
        return loadSplat(rootUrl, this.scene).then(result => {
          this.containers.entity.set(result);
          return result.meshes;
        });
      case 'entity':
      case 'model':
      default:
        return load3DEntity(rootUrl, this.scene, isDefault, progress =>
          this.updateLoadingText(progress),
        ).then(result => {
          this.containers.entity.set(result);
          return result.meshes;
        });
    }
  }

  public async addEntityToScene(entityUrl: string) {
    return this.loadEntity(false, entityUrl, 'entity', false);
  }

  public async createScreenshot() {
    this.hideMesh('marker', false);
    await new Promise<any>((resolve, __) => this.getEngine().onEndFrameObservable.add(resolve));
    const result = await new Promise<string>((resolve, reject) => {
      const _activeCamera = this.getScene().activeCamera;
      if (_activeCamera instanceof Camera) {
        Tools.CreateScreenshotUsingRenderTarget(
          this.getEngine(),
          _activeCamera,
          { precision: 2 },
          async screenshot => {
            await fetch(screenshot)
              .then(res => res.blob())
              .then(blob => Tools.Download(blob, `Kompakkt-${Date.now()}.png`))
              .then(() => resolve(screenshot))
              .catch(e => {
                console.error(e);
                reject(e);
              });
          },
        );
      }
    });
    this.hideMesh('marker', true);
    return result;
  }

  public async createPreviewScreenshot(): Promise<string> {
    this.hideMesh('marker', false);

    const clearColor = this.getScene().clearColor;
    this.getScene().clearColor = new Color4(0, 0, 0, 0);

    await new Promise<any>((resolve, __) => {
      this.getEngine().onEndFrameObservable.add(resolve);
    });
    const result = await new Promise<string>((resolve, __) => {
      const _activeCamera = this.getScene().activeCamera;

      if (_activeCamera instanceof Camera) {
        Tools.CreateScreenshotUsingRenderTarget(
          this.getEngine(),
          _activeCamera,
          { width: 360, height: 225 }, // 16:10
          screenshot => {
            this.getScene().clearColor = clearColor;
            resolve(screenshot);
          },
        );
      }
    });
    this.hideMesh('marker', true);

    return result;
  }

  public async checkWebGPUSupport() {
    return WebGPUEngine.IsSupportedAsync.then(result => {
      console.log('WebGPU supported:', result);
      return result;
    });
  }
}
