import { Service, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  AbstractMesh,
  AnimationGroup,
  Color3,
  HighlightLayer,
  Mesh,
  Node,
  PointerEventTypes,
  type Observer,
  type PointerInfo,
} from '@babylonjs/core';
import { IIIFSceneBuilderService } from '../../iiif/scene-builder';
import { BabylonService } from '../babylon/babylon.service';
import { isWithin, movesPart, partOf, type GraphNode } from './object-selection';

/** glow colour of the selected object (the app's accent colour) */
const HIGHLIGHT = Color3.FromHexString('#e91e63');

/**
 * Selecting an object of the loaded model by clicking it while the Animations panel is open: the
 * object (a part of the model, see `partOf`) glows, and the panel lists only its animations.
 */
@Service()
export class ObjectSelectionService {
  #babylon = inject(BabylonService);
  #iiif = inject(IIIFSceneBuilderService);
  #selected = signal<Node | null>(null);
  #highlight: HighlightLayer | null = null;
  #highlightScene: ReturnType<BabylonService['getScene']> | null = null;
  #observer: Observer<PointerInfo> | null = null;
  #observerScene: ReturnType<BabylonService['getScene']> | null = null;

  /** the selected part of the model, or null */
  readonly selected = this.#selected.asReadonly();
  /** clicks select only while enabled (the Animations panel is shown) */
  readonly enabled = signal(false);
  /** name of the selected part */
  readonly selectedName = computed(() => this.#selected()?.name ?? '');

  constructor() {
    // listen to clicks only while enabled; disabling clears the selection
    effect(() => {
      if (this.enabled()) untracked(() => this.#listen());
      else untracked(() => this.#stopListening());
    });
    // another entity: the old selection is gone
    effect(() => {
      this.#babylon.containers.entity();
      untracked(() => this.clear());
    });
    // the glow follows the selection
    effect(() => {
      const part = this.#selected();
      untracked(() => this.#outline(part));
    });
  }

  select(part: Node | null): void {
    this.#selected.set(part);
  }

  clear(): void {
    this.#selected.set(null);
  }

  /** Whether the group moves the selected part (true when nothing is selected). */
  moves(group: AnimationGroup): boolean {
    const part = this.#selected();
    if (!part) return true;
    const targets = group.targetedAnimations
      .map(ta => ta.target as GraphNode | null)
      .filter((t): t is GraphNode => !!t && typeof t.getChildren === 'function');
    return movesPart(targets, part as unknown as GraphNode, this.#jointsOf(part));
  }

  /** Joints (bones and their linked nodes) of the skeletons that deform meshes of `part`. */
  #jointsOf(part: Node): ReadonlySet<GraphNode> {
    const joints = new Set<GraphNode>();
    for (const mesh of this.#babylon.containers.entity()?.meshes ?? []) {
      if (!mesh.skeleton || !isWithin(mesh as unknown as GraphNode, part as unknown as GraphNode)) {
        continue;
      }
      for (const bone of mesh.skeleton.bones) {
        joints.add(bone as unknown as GraphNode);
        const linked = bone.getTransformNode();
        if (linked) joints.add(linked as unknown as GraphNode);
      }
    }
    return joints;
  }

  #listen(): void {
    if (this.#observer) return;
    const scene = this.#babylon.getScene();
    this.#observerScene = scene;
    this.#observer = scene.onPointerObservable.add(info => {
      if (info.type !== PointerEventTypes.POINTERTAP) return;
      this.#onTap();
    });
  }

  #stopListening(): void {
    if (this.#observer) this.#observerScene?.onPointerObservable.remove(this.#observer);
    this.#observer = null;
    this.#observerScene = null;
    this.clear();
  }

  #onTap(): void {
    const scene = this.#babylon.getScene();
    const modelMeshes = new Set<AbstractMesh>(this.#babylon.containers.entity()?.meshes ?? []);
    const triggers = this.#iiif.triggerMeshes();
    // Kompakkt keeps models unpickable while viewing, so model meshes are picked by membership
    const pick = scene.pick(
      scene.pointerX,
      scene.pointerY,
      mesh =>
        mesh.isEnabled() &&
        mesh.isVisible &&
        (modelMeshes.has(mesh) || triggers.has(mesh) || mesh.isPickable),
    );
    const mesh = pick?.pickedMesh ?? null;
    if (!mesh) return this.clear();
    if (triggers.has(mesh)) return;
    if (!modelMeshes.has(mesh)) return;
    this.select(partOf(mesh as unknown as GraphNode) as unknown as Node);
  }

  #outline(part: Node | null): void {
    const scene = this.#babylon.getScene();
    // a layer of a disposed or replaced scene is unusable: drop it and create a fresh one
    if (this.#highlight && (this.#highlightScene !== scene || scene.isDisposed)) {
      this.#highlight = null;
    }
    this.#highlight?.removeAllMeshes();
    if (!part) return;
    const meshes = (this.#babylon.containers.entity()?.meshes ?? []).filter(
      (mesh): mesh is Mesh =>
        mesh instanceof Mesh &&
        mesh.getTotalVertices() > 0 &&
        isWithin(mesh as unknown as GraphNode, part as unknown as GraphNode),
    );
    if (!meshes.length) return;
    if (!this.#highlight) {
      this.#highlight = new HighlightLayer('object-selection', scene);
      this.#highlightScene = scene;
    }
    for (const mesh of meshes) this.#highlight.addMesh(mesh, HIGHLIGHT);
  }
}
