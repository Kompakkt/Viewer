import { Service, computed, effect, inject, signal, untracked } from '@angular/core';
import { AnimationGroup, TransformNode } from '@babylonjs/core';
import { BabylonService } from '../babylon/babylon.service';
import type { Direction } from '../playback/playback-math';

export type AnimTarget = {
  name: string;
  node: TransformNode;
};

export type AnimationTreeNode = {
  kind: 'group';
  group: AnimationGroup;
  targets: AnimTarget[];
};

@Service()
export class AnimationService {
  private babylon = inject(BabylonService);
  private beforePlayHook: (() => void) | null = null;

  readonly animationGroups$ = signal<AnimationGroup[] | undefined>(undefined);
  readonly activeGroup$ = signal<AnimationGroup | null>(null);
  /** direction of the active preview */
  readonly activeDirection$ = signal<Direction>(1);

  readonly tree$ = computed(() => this.buildTree(this.animationGroups$()));

  constructor() {
    effect(() => {
      const entity = this.babylon.containers.entity();
      // Stop any previously-active group first. The group belongs to the previous
      // entity and will be disposed by Babylon's clearScene; stop()/reset() are
      // defensively guarded (try/catch on reset()) so this is safe.
      // Untracked: stop() reads activeGroup$, which must not become a dependency here.
      untracked(() => this.stop());
      // Babylon's glTF loader auto-starts the first AnimationGroup on import
      // (animationStartMode default = FIRST). Reflect that auto-started state in
      // activeGroup$ so the panel can show a Stop button for the
      // already-playing animation instead of a Play button.
      const groups = entity?.animationGroups ?? undefined;
      this.animationGroups$.set(groups);
      const started = groups?.find(g => g.isStarted) ?? null;
      this.activeGroup$.set(started);
    });
  }

  registerBeforePlayHook(fn: () => void): void {
    this.beforePlayHook = fn;
  }

  private runBeforePlay(): void {
    try {
      this.beforePlayHook?.();
    } catch {
      // best-effort; never block preview play
    }
  }

  /** Plays a group in a loop, forwards or (direction -1) from its last frame to its first. */
  play(group: AnimationGroup, direction: Direction = 1): void {
    this.runBeforePlay();
    if (this.activeGroup$() === group && this.activeDirection$() === direction) return;
    this.stop();
    if (direction === 1) group.play(true);
    else group.start(true, 1, group.to, group.from);
    this.activeGroup$.set(group);
    this.activeDirection$.set(direction);
  }

  stop(): void {
    const active = this.activeGroup$();
    if (!active) return;
    active.stop();
    try {
      active.reset();
    } catch {
      // reset can throw on disposed groups; safe to ignore for preview
    }
    this.activeGroup$.set(null);
  }

  focusTarget(target: AnimTarget): void {
    const node = target.node as unknown as { getAbsolutePosition?: () => unknown };
    const pos =
      typeof node.getAbsolutePosition === 'function' ? node.getAbsolutePosition() : undefined;
    if (!pos) return;
    this.babylon.cameraManager.setActiveCameraTarget(pos as never, 2);
  }

  dispose(): void {
    this.stop();
    this.animationGroups$.set(undefined);
    this.activeGroup$.set(null);
  }

  private buildTree(groups: AnimationGroup[] | undefined): AnimationTreeNode[] {
    if (!groups?.length) return [];

    const normTarget = (t: unknown): AnimTarget => {
      const node = t as TransformNode;
      return {
        name: node?.name || '<unnamed>',
        node,
      };
    };

    return groups.map(group => ({
      kind: 'group' as const,
      group,
      targets: Array.from(
        new Map(
          group.targetedAnimations.map(ta => [ta.target?.uniqueId ?? 0, normTarget(ta.target)]),
        ).values(),
      ),
    }));
  }
}
