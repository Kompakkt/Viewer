import { Service, inject, signal } from '@angular/core';
import type { Observer, Scene } from '@babylonjs/core';
import { Matrix, Vector3 } from '@babylonjs/core';
import { BabylonService } from '../babylon/babylon.service';

export interface MarkerScreenPoint {
  top: number;
  left: number;
  z: number;
  behind: boolean;
}

/**
 * Projects annotation marker meshes to screen space once per rendered frame,
 * so annotation overlays can consume positions as signal state instead of
 * running their own polling loops.
 */
@Service()
export class MarkerProjectionService {
  #babylon = inject(BabylonService);

  #registered = new Map<string, string>();
  #observer: Observer<Scene> | undefined;

  // Raw (unclamped) screen-space point per registered annotation marker;
  // written only when a value actually changed
  positions = signal<ReadonlyMap<string, MarkerScreenPoint>>(new Map());
  viewportSize = signal<{ width: number; height: number }>({ width: 0, height: 0 });

  register(annotationId: string, meshName: string): void {
    this.#registered.set(annotationId, meshName);
    this.#ensureObserver();
  }

  unregister(annotationId: string): void {
    this.#registered.delete(annotationId);
    const positions = this.positions();
    if (positions.has(annotationId)) {
      const next = new Map(positions);
      next.delete(annotationId);
      this.positions.set(next);
    }
    if (this.#registered.size > 0 || !this.#observer) return;
    this.#babylon.getScene().onBeforeRenderObservable.remove(this.#observer);
    this.#observer = undefined;
  }

  #ensureObserver(): void {
    if (this.#observer) return;
    this.#observer = this.#babylon.getScene().onBeforeRenderObservable.add(() => this.#update());
  }

  #update(): void {
    const scene = this.#babylon.getScene();
    const camera = scene.activeCamera;
    if (!camera) return;

    const engine = this.#babylon.getEngine();
    const [width, height] = [engine.getRenderWidth(), engine.getRenderHeight()];
    const viewport = this.viewportSize();
    if (width !== viewport.width || height !== viewport.height) {
      this.viewportSize.set({ width, height });
    }

    const current = this.positions();
    const next = new Map<string, MarkerScreenPoint>();
    let changed = current.size !== this.#registered.size;

    for (const [id, meshName] of this.#registered) {
      const mesh = scene.getMeshByName(meshName);
      if (!mesh) continue;
      const p = Vector3.Project(
        mesh.getBoundingInfo().boundingBox.centerWorld,
        Matrix.Identity(),
        scene.getTransformMatrix(),
        camera.viewport.toGlobal(width, height),
      );
      const point: MarkerScreenPoint = {
        top: Math.round(p.y),
        left: Math.round(p.x),
        z: Math.round(p.z * 1000000) / 1000000,
        behind: mesh.isOccluded,
      };
      next.set(id, point);
      const prev = current.get(id);
      if (
        !prev ||
        prev.top !== point.top ||
        prev.left !== point.left ||
        prev.z !== point.z ||
        prev.behind !== point.behind
      ) {
        changed = true;
      }
    }

    if (changed) this.positions.set(next);
  }
}
