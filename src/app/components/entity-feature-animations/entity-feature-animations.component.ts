import { Component, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AnimationGroup } from '@babylonjs/core';
import {
  ButtonComponent,
  DetailsComponent,
  SlideToggleComponent,
  TooltipDirective,
} from '@kompakkt/komponents';
import { AnimationService, AnimTarget } from '../../services/animation/animation.service';
import { FluentPipe } from '../../pipes/fluent.pipe';
import { AnimationGroupControlsComponent } from './animation-group-controls/animation-group-controls.component';
import { SequenceEditorService } from 'src/app/services/sequence-editor.service';
import { ProcessingService } from 'src/app/services/processing/processing.service';
import { ObjectSelectionService } from '../../services/animation/object-selection.service';
import { OverlayService } from '../../services/overlay/overlay.service';

@Component({
  selector: 'app-entity-feature-animations',
  templateUrl: './entity-feature-animations.component.html',
  styleUrls: ['./entity-feature-animations.component.scss'],

  imports: [
    MatIconModule,
    FluentPipe,
    TooltipDirective,
    DetailsComponent,
    SlideToggleComponent,
    AnimationGroupControlsComponent,
    ButtonComponent,
  ],
  host: { '(document:keydown.escape)': 'onEscape($event)' },
})
export class EntityFeatureAnimationsComponent implements OnDestroy {
  #sequenceEditorService = inject(SequenceEditorService);
  processing = inject(ProcessingService);
  anim = inject(AnimationService);
  selection = inject(ObjectSelectionService);
  #overlay = inject(OverlayService);

  /** the panel is shown: clicks in the scene select objects */
  readonly #shown = computed(() => {
    const sidenav = this.#overlay.sidenav();
    return sidenav.open && sidenav.mode === 'animations';
  });

  constructor() {
    effect(() => this.selection.enabled.set(this.#shown()));
  }

  isAnnotationMode = computed(() => this.processing.mode() === 'annotation');

  readonly tree = this.anim.tree$;
  readonly activeGroup = this.anim.activeGroup$;
  readonly hideEmpty = signal(false);
  /** Escape clears the selection, unless something else (a field, a drag, a dialog) used it. */
  onEscape(event: Event): void {
    const target = event.target as HTMLElement | null;
    const editing =
      !!target &&
      (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    if (event.defaultPrevented || editing) return;
    this.selection.clear();
  }

  readonly filteredTree = computed(() => {
    this.selection.selected();
    const nodes = this.tree().filter(n => this.selection.moves(n.group));
    if (!this.hideEmpty()) return nodes;
    return nodes.filter(n => !this.#isGroupEmpty(n.group));
  });

  /** The one expanded group in the list; opening another collapses it. */
  readonly openGroupId = signal<number | null>(null);

  onExpandedChange(groupId: number, expanded: boolean) {
    if (expanded) this.openGroupId.set(groupId);
    else if (this.openGroupId() === groupId) this.openGroupId.set(null);
  }

  #isGroupEmpty(group: AnimationGroup): boolean {
    return group.targetedAnimations.every(ta => {
      const keys = ta.animation?.getKeys();
      if (!keys || keys.length <= 1) return true;
      const first = JSON.stringify(keys.at(0)!.value);
      return keys.every(k => JSON.stringify(k.value) === first);
    });
  }

  play(group: AnimationGroup) {
    this.anim.play(group);
  }

  playReverse(group: AnimationGroup) {
    this.anim.play(group, -1);
  }

  stop() {
    this.anim.stop();
  }

  focus(target: AnimTarget) {
    this.anim.focusTarget(target);
  }

  addToSequenceEditor(animationGroup: AnimationGroup) {
    this.#sequenceEditorService.addSequenceItem(animationGroup);
  }

  ngOnDestroy() {
    this.selection.enabled.set(false);
    this.anim.dispose();
  }
}
