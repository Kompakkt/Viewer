import { DestroyRef, Service, inject } from '@angular/core';
import {
  type AudioEngineV2,
  CreateAudioEngineAsync,
  type Observer,
  type Scene,
} from '@babylonjs/core';
import { BabylonService } from '../services/babylon/babylon.service';

/**
 * The audio engine of IIIF scenes (Babylon's AudioEngineV2), created on first use. Its listener
 * follows the scene's active camera. Until the user interacts with the page, the browser keeps it
 * locked and Babylon shows its unmute button; a click anywhere unlocks it.
 */
@Service()
export class IIIFAudioEngineService {
  #babylon = inject(BabylonService);
  #engine?: Promise<AudioEngineV2>;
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

  async #create(): Promise<AudioEngineV2> {
    const engine = await CreateAudioEngineAsync();
    const scene = this.#babylon.getScene();
    engine.listener.attach(scene.activeCamera);
    this.#cameraObserver = scene.onActiveCameraChanged.add(() =>
      engine.listener.attach(scene.activeCamera),
    );
    return engine;
  }
}
