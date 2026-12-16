import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { AnimationGroup } from '@babylonjs/core';
import { CdkDragDrop } from '@angular/cdk/drag-drop';
import { v7 as uuid } from 'uuid';
import { AnimationService } from './animation/animation.service';
import { IIIFImportService } from '../iiif/import.service';
import {
  iiifSequence,
  isIIIFItem,
  withIIIFSequence,
  type IIIFCommentItem,
  type IIIFInteractionItem,
  type IIIFPresenceItem,
  type IIIFRowRef,
} from '../iiif/iiif-sequence';

export type Sequence = {
  id: string;
  kind: 'sequence';
  name: string;
  duration: number;
  animationGroup: AnimationGroup | undefined;
  holdEndState: boolean;
  /** plays its animation backwards (from its last frame to its first) */
  reverse: boolean;
};

export type Spacer = {
  id: string;
  kind: 'spacer';
  name: string;
  duration: number;
  /** spacers of the IIIF sequence: the item of their row (seconds instead of frames) */
  rowOf?: IIIFRowRef;
};

export type TimelineItem =
  | Sequence
  | Spacer
  | IIIFPresenceItem
  | IIIFCommentItem
  | IIIFInteractionItem;

export type NamedSequence = {
  id: string;
  name: string;
  timelines: TimelineItem[][];
  /** the timeline of an imported IIIF scene (see iiif-sequence.ts); its times are seconds */
  iiif?: { duration?: number };
};

@Service()
export class SequenceEditorService {
  private readonly _defaultId = uuid();
  readonly sequences = signal<NamedSequence[]>([
    {
      id: this._defaultId,
      name: 'Sequence 1',
      timelines: [[]],
    },
  ]);
  readonly activeSequenceId = signal<string>(this._defaultId);
  readonly timelines = computed(() => {
    const seq = this.sequences().find(s => s.id === this.activeSequenceId());
    return seq?.timelines ?? [[]];
  });
  readonly latestItem = signal<TimelineItem | undefined>(undefined);
  readonly selectedItem = signal<TimelineItem | undefined>(undefined);
  readonly canAddTimeline = computed(() => {
    const timelines = this.timelines();
    if (timelines.length === 0) return true;
    const lastTimeline = timelines.at(-1);
    return (lastTimeline ?? []).length !== 0;
  });
  readonly activeSequence = computed(() =>
    this.sequences().find(s => s.id === this.activeSequenceId()),
  );
  /** the IIIF sequence is active: its items are edited through IIIFImportService.editTiming */
  readonly isIIIFActive = computed(() => !!this.activeSequence()?.iiif);
  readonly normalSequenceCount = computed(() => this.sequences().filter(s => !s.iiif).length);

  #animation = inject(AnimationService);
  #iiif = inject(IIIFImportService);

  private updateActiveTimelines(fn: (t: TimelineItem[][]) => TimelineItem[][]): void {
    this.sequences.update(seqs =>
      seqs.map(s => (s.id === this.activeSequenceId() ? { ...s, timelines: fn(s.timelines) } : s)),
    );
  }

  private insertItem(item: TimelineItem): void {
    if (this.isIIIFActive()) this.switchSequence(this.sequences().find(s => !s.iiif)!.id);
    const after = this.selectedItem();
    const currentTimelines = this.timelines();
    if (currentTimelines.length === 0) {
      this.updateActiveTimelines(() => [[item]]);
    } else if (after) {
      this.updateActiveTimelines(() =>
        currentTimelines.map(timeline => {
          const idx = timeline.findIndex(it => it.id === after.id);
          if (idx === -1) return timeline;
          return [...timeline.slice(0, idx + 1), item, ...timeline.slice(idx + 1)];
        }),
      );
    } else {
      this.updateActiveTimelines(() => {
        const next = [...currentTimelines];
        next[0] = [...(next.at(0) ?? []), item];
        return next;
      });
    }
    this.latestItem.set(item);
  }

  constructor() {
    effect(() => {
      this.selectedItem.set(this.latestItem());
    });
    // The IIIF sequence follows the imported scene's model (import, every edit, clearing).
    effect(() => {
      const model = this.#iiif.sceneModel();
      untracked(() => this.#syncIIIF(model ? (iiifSequence(model) as NamedSequence) : undefined));
    });
  }

  addSequence(): string {
    const id = uuid();
    const n = this.normalSequenceCount() + 1;
    this.sequences.update(seqs => [...seqs, { id, name: `Sequence ${n}`, timelines: [[]] }]);
    this.activeSequenceId.set(id);
    const selected = this.selectedItem();
    if (selected && isIIIFItem(selected)) this.selectedItem.set(undefined);
    return id;
  }

  removeSequence(id: string): void {
    if (this.sequences().find(s => s.id === id)?.iiif) return;
    this.sequences.update(seqs => {
      if (seqs.filter(s => !s.iiif).length <= 1) return seqs;
      return seqs.filter(s => s.id !== id);
    });
    if (this.activeSequenceId() === id && !this.sequences().some(s => s.id === id)) {
      this.switchSequence(this.sequences().find(s => !s.iiif)?.id ?? '');
    }
  }

  renameSequence(id: string, name: string): void {
    if (this.sequences().find(s => s.id === id)?.iiif) return;
    this.sequences.update(seqs =>
      seqs.map(s => (s.id === id ? { ...s, name: name || 'Untitled Sequence' } : s)),
    );
  }

  switchSequence(id: string): void {
    this.activeSequenceId.set(id);
    this.selectedItem.set(undefined);
  }

  addSequenceItem(animationGroup: AnimationGroup) {
    this.insertItem({
      id: uuid(),
      kind: 'sequence',
      animationGroup,
      name: animationGroup.name,
      duration: animationGroup.to - animationGroup.from,
      // New items keep their last pose; resetting is the exception.
      holdEndState: true,
      reverse: false,
    });
  }

  addSpacer() {
    if (this.isIIIFActive()) return;
    this.insertItem({
      id: uuid(),
      kind: 'spacer',
      name: 'Spacer',
      duration: 60,
    });
  }

  updateItem(item: TimelineItem) {
    if (this.isIIIFActive()) return;
    this.updateActiveTimelines(timelines =>
      timelines.map(row => row.map(it => (it.id === item.id ? item : it))),
    );
    if (this.selectedItem()?.id === item.id) this.selectedItem.set(item);
  }

  duplicateItem(item: TimelineItem) {
    if (this.isIIIFActive()) return;
    const newItem: TimelineItem = {
      ...item,
      id: uuid(),
    };
    const currentTimelines = this.timelines();
    const newTimelines = currentTimelines.map(timeline => {
      const idx = timeline.findIndex(seq => seq.id === item.id);
      if (idx === -1) return timeline;
      return [...timeline.slice(0, idx + 1), newItem, ...timeline.slice(idx + 1)];
    });
    this.updateActiveTimelines(() => newTimelines);
  }

  removeItem(item: TimelineItem) {
    if (this.isIIIFActive()) return;
    this.updateActiveTimelines(timelines =>
      timelines.map(row => row.filter(it => it.id !== item.id)),
    );
    const flat = this.timelines().flat();
    this.selectedItem.set(flat.length > 0 ? flat.at(-1) : undefined);
  }

  addTimeline() {
    if (this.isIIIFActive()) return;
    this.updateActiveTimelines(t => [...t, []]);
  }

  moveItem(event: CdkDragDrop<TimelineItem[]>) {
    if (this.isIIIFActive()) return;
    const moved = event.previousContainer.data[event.previousIndex];
    if (event.previousContainer === event.container) {
      if (event.previousIndex === event.currentIndex) return;
      this.updateActiveTimelines(timelines => {
        const i = this.#timelineIndexOf(event.container.data, timelines);
        if (i === -1) return timelines;
        const row = [...timelines[i]];
        row.splice(event.previousIndex, 1);
        row.splice(event.currentIndex, 0, moved);
        const next = [...timelines];
        next[i] = row;
        return next;
      });
    } else {
      this.updateActiveTimelines(timelines => {
        const fromI = this.#timelineIndexOf(event.previousContainer.data, timelines);
        const toI = this.#timelineIndexOf(event.container.data, timelines);
        if (fromI === -1 || toI === -1) return timelines;
        const fromRow = [...timelines[fromI]];
        const toRow = [...timelines[toI]];
        fromRow.splice(event.previousIndex, 1);
        toRow.splice(event.currentIndex, 0, moved);
        const next = [...timelines];
        next[fromI] = fromRow;
        next[toI] = toRow;
        return next;
      });
    }
    this.selectedItem.set(moved);
  }

  removeTimeline(index: number) {
    if (this.isIIIFActive()) return;
    const currentTimelines = this.timelines();
    const removedTimeline = currentTimelines[index];
    const filtered = currentTimelines.filter((_, i) => i !== index);
    this.updateActiveTimelines(() => (filtered.length === 0 ? [[]] : filtered));
    if (this.selectedItem() && removedTimeline.some(it => it.id === this.selectedItem()!.id)) {
      this.selectedItem.set(undefined);
    }
  }

  serialize(): string {
    return JSON.stringify(
      this.sequences().filter(s => !s.iiif),
      (key, value) => (key === 'animationGroup' ? undefined : value),
    );
  }

  serializeActive(): string {
    const seq = this.sequences().find(s => s.id === this.activeSequenceId());
    // ponytail: empty array download; guard in component if UX matters
    if (!seq || seq.iiif) return '[]';
    return JSON.stringify([seq], (key, value) => (key === 'animationGroup' ? undefined : value));
  }

  deserializeOrMerge(json: string): void {
    // ponytail: error guard lives in importTimeline component method; extract if more callers appear
    const groups = this.#animation.animationGroups$() ?? [];
    const data = JSON.parse(json) as NamedSequence[];
    const normal = this.sequences().filter(s => !s.iiif);
    const isEmpty = normal.length === 1 && normal[0].timelines.every(row => row.length === 0);
    const imported: NamedSequence[] = data.map(seq => ({
      id: uuid(),
      name: seq.name,
      timelines: seq.timelines.map(row =>
        row.map(item =>
          item.kind === 'sequence'
            ? {
                ...item,
                id: uuid(),
                animationGroup: groups.find(g => g.name === item.name),
                holdEndState: item.holdEndState ?? false,
                // files written before items had a direction play forwards
                reverse: item.reverse ?? false,
              }
            : {
                // ponytail: same as sequence above
                ...item,
                id: uuid(),
              },
        ),
      ),
    }));
    if (imported.length === 0) return;
    if (isEmpty) this.sequences.update(seqs => [...seqs.filter(s => s.iiif), ...imported]);
    else this.sequences.update(seqs => [...seqs, ...imported]);
    this.switchSequence(imported.at(0)!.id);
  }

  #syncIIIF(sequence: NamedSequence | undefined) {
    const next = withIIIFSequence(this.sequences(), this.activeSequenceId(), sequence, () => ({
      id: uuid(),
      name: 'Sequence 1',
      timelines: [[]],
    }));
    this.sequences.set(next.sequences);
    this.activeSequenceId.set(next.activeId);
    const selected = this.selectedItem();
    if (selected && isIIIFItem(selected)) {
      this.selectedItem.set(sequence?.timelines.flat().find(item => item.id === selected.id));
    }
  }

  #timelineIndexOf(rowData: TimelineItem[], timelines: TimelineItem[][]): number {
    return timelines.findIndex(t => t === rowData);
  }
}
