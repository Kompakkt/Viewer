import { DestroyRef, Service, inject } from '@angular/core';
import {
  type AudioEngineV2,
  CreateAudioEngineAsync,
  type Observer,
  type Scene,
} from '@babylonjs/core';

/**
 * The one audio engine of the Viewer (Babylon's AudioEngineV2), created on first use on its own
 * AudioContext. Audio entities, IIIF scenes and the audio tracks of sequences all play on it.
 * Until the user interacts with the page, the browser keeps it locked and Babylon shows its unmute
 * button; a click anywhere unlocks it. Its listener follows the active camera of the scene given
 * to followCamera.
 */
@Service()
export class AudioEngineService {
  #engine?: Promise<AudioEngineV2>;
  #context?: AudioContext;
  #scene?: Scene;
  #cameraObserver?: Observer<Scene>;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#cameraObserver?.remove();
      this.#cameraObserver = undefined;
      void this.#engine?.then(engine => engine.dispose()).catch(() => undefined);
      this.#engine = undefined;
    });
  }

  /** The engine; a failed creation is tried again on the next call. */
  get(): Promise<AudioEngineV2> {
    this.#engine ??= this.#create().catch((error: unknown) => {
      this.#engine = undefined;
      throw error;
    });
    return this.#engine;
  }

  /** Sample rate of the engine's AudioContext; undefined before the engine is created. */
  sampleRate(): number | undefined {
    return this.#context?.sampleRate;
  }

  /** The listener follows this scene's active camera (now, or once the engine exists). */
  followCamera(scene: Scene): void {
    this.#scene = scene;
    if (this.#engine) void this.#engine.then(engine => this.#attach(engine)).catch(() => undefined);
  }

  async #create(): Promise<AudioEngineV2> {
    this.#context ??= new AudioContext();
    const engine = await CreateAudioEngineAsync({ audioContext: this.#context });
    this.#attach(engine);
    return engine;
  }

  #attach(engine: AudioEngineV2) {
    const scene = this.#scene;
    if (!scene) return;
    this.#cameraObserver?.remove();
    engine.listener.attach(scene.activeCamera);
    this.#cameraObserver = scene.onActiveCameraChanged.add(() =>
      engine.listener.attach(scene.activeCamera),
    );
  }
}
