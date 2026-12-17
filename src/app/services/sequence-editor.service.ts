import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { AnimationGroup } from '@babylonjs/core';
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
import {
  audioName,
  cleanTracks,
  firstFreeStart,
  normalizeAudioItem,
  trackKindsFor,
  type AudioItem,
  type AudioSource,
  type TrackKind,
} from './playback/audio-math';
import { normalizeSpeed, speedDuration } from './playback/playback-math';
import {
  normalizeTrims,
  splitAt,
  trimEdge,
  type Edge,
  type Neighbours,
  type TrimResult,
} from './playback/trim-math';
import { normalizeTrack, placeItem, trackEnd, type Placed } from './playback/track-math';

export type { AudioItem, AudioSource, TrackKind } from './playback/audio-math';

export type Sequence = {
  id: string;
  kind: 'sequence';
  name: string;
  /** first frame on the time axis (whole frames) */
  start: number;
  duration: number;
  animationGroup: AnimationGroup | undefined;
  holdEndState: boolean;
  /** plays its animation backwards (from its last frame to its first) */
  reverse: boolean;
  /** playback speed of its animation (1 = as authored); duration = animation length / speed */
  speed: number;
  /** animation frames left out at the start of its animation (trim, ≥ 0) */
  trimStart: number;
  /** animation frames left out at the end of its animation (trim, ≥ 0) */
  trimEnd: number;
};

export type Spacer = {
  id: string;
  kind: 'spacer';
  name: string;
  /** first frame on the time axis; spacers of the IIIF sequence start their row (0) */
  start: number;
  duration: number;
  /** spacers of the IIIF sequence: the item of their row (seconds instead of frames) */
  rowOf?: IIIFRowRef;
};

export type TimelineItem =
  | Sequence
  | Spacer
  | AudioItem
  | IIIFPresenceItem
  | IIIFCommentItem
  | IIIFInteractionItem;

export type NamedSequence = {
  id: string;
  name: string;
  timelines: TimelineItem[][];
  /** one per track; missing entries are animation tracks */
  trackKinds?: TrackKind[];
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
  /** a track of either kind can be added (see canAddTrack) */
  readonly canAddTimeline = computed(
    () => this.canAddTrack('animation') || this.canAddTrack('audio'),
  );
  readonly activeSequence = computed(() =>
    this.sequences().find(s => s.id === this.activeSequenceId()),
  );
  /** the kind of each track of the active sequence */
  readonly trackKinds = computed(() =>
    trackKindsFor(this.activeSequence()?.trackKinds, this.timelines().length),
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

  /** Changes the active sequence's tracks and their kinds in one step. */
  private updateActiveTracks(
    fn: (
      tracks: TimelineItem[][],
      kinds: TrackKind[],
    ) => { tracks: TimelineItem[][]; kinds: TrackKind[] },
  ): void {
    this.sequences.update(seqs =>
      seqs.map(s => {
        if (s.id !== this.activeSequenceId()) return s;
        const next = fn(s.timelines, trackKindsFor(s.trackKinds, s.timelines.length));
        return { ...s, timelines: next.tracks, trackKinds: next.kinds };
      }),
    );
  }

  private insertItem(item: TimelineItem & { start: number }): void {
    if (this.isIIIFActive()) this.switchSequence(this.sequences().find(s => !s.iiif)!.id);
    const selected = this.selectedItem();
    const kinds = this.trackKinds();
    const wantedKind: TrackKind = item.kind === 'audio' ? 'audio' : 'animation';
    const selectedRow = selected ? this.rowOf(selected.id) : -1;
    const row =
      selectedRow !== -1 && (item.kind === 'spacer' || kinds[selectedRow] === wantedKind)
        ? selectedRow
        : Math.max(0, kinds.indexOf(wantedKind));
    this.updateActiveTimelines(timelines => {
      const next = timelines.length === 0 ? [[]] : [...timelines];
      const track = next[row] ?? [];
      next[row] = [...track, { ...item, start: Math.ceil(trackEnd(track as Placed[])) }];
      return next;
    });
    this.latestItem.set(this.#find(item.id) ?? item);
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
    if (this.isIIIFActive()) this.switchSequence(this.sequences().find(s => !s.iiif)!.id);
    if (!this.trackKinds().includes('animation')) this.addTimeline('animation');
    this.insertItem({
      id: uuid(),
      kind: 'sequence',
      start: 0,
      animationGroup,
      name: animationGroup.name,
      duration: animationGroup.to - animationGroup.from,
      // New items keep their last pose; resetting is the exception.
      holdEndState: true,
      reverse: false,
      speed: 1,
      trimStart: 0,
      trimEnd: 0,
    });
  }

  addSpacer() {
    if (this.isIIIFActive()) return;
    this.insertItem({
      id: uuid(),
      kind: 'spacer',
      name: 'Spacer',
      start: 0,
      duration: 60,
    });
  }

  updateItem(item: TimelineItem) {
    if (this.isIIIFActive()) return;
    this.updateActiveTimelines(timelines =>
      timelines.map(row =>
        row.some(it => it.id === item.id)
          ? this.#sorted(row.map(it => (it.id === item.id ? item : it)))
          : row,
      ),
    );
    if (this.selectedItem()?.id === item.id) this.selectedItem.set(item);
  }

  duplicateItem(item: TimelineItem) {
    if (this.isIIIFActive()) return;
    const row = this.rowOf(item.id);
    if (row === -1 || !('start' in item)) return;
    const track = this.timelines()[row] as Placed[];
    const end = Math.ceil(item.start + item.duration);
    const start = placeItem(track, item.duration, end) === end ? end : Math.ceil(trackEnd(track));
    const copy = { ...item, id: uuid(), start } as TimelineItem;
    this.updateActiveTimelines(timelines =>
      timelines.map((t, i) => (i === row ? this.#sorted([...t, copy]) : t)),
    );
  }

  removeItem(item: TimelineItem) {
    if (this.isIIIFActive()) return;
    this.updateActiveTimelines(timelines =>
      timelines.map(row => row.filter(it => it.id !== item.id)),
    );
    const flat = this.timelines().flat();
    this.selectedItem.set(flat.length > 0 ? flat.at(-1) : undefined);
  }

  /** Adds an empty track: animation tracks before the audio tracks, audio tracks at the end. */
  addTimeline(kind: TrackKind = 'animation') {
    if (this.isIIIFActive()) return;
    this.updateActiveTracks((tracks, kinds) => {
      const at = kind === 'audio' ? tracks.length : kinds.filter(k => k === 'animation').length;
      return {
        tracks: [...tracks.slice(0, at), [], ...tracks.slice(at)],
        kinds: [...kinds.slice(0, at), kind, ...kinds.slice(at)],
      };
    });
  }

  /** A track of `kind` can be added unless the last track of that kind is still empty. */
  canAddTrack(kind: TrackKind): boolean {
    const kinds = this.trackKinds();
    const last = kinds.lastIndexOf(kind);
    return last === -1 || (this.timelines()[last] ?? []).length !== 0;
  }

  /** Whether `item` may lie in track `row`: audio items on audio tracks, animations on animation tracks, spacers anywhere. */
  canHold(row: number, item: TimelineItem): boolean {
    const kind = this.trackKinds()[row];
    if (kind === undefined) return false;
    if (item.kind === 'spacer') return true;
    return (item.kind === 'audio') === (kind === 'audio');
  }

  /**
   * Adds an audio item at the end of audio track `row`; its length is set once its file loads.
   * Returns its id, or undefined when it was rejected (IIIF sequence active, `row` no audio track).
   */
  addAudioItem(row: number, source: AudioSource): string | undefined {
    const id = uuid();
    if (this.isIIIFActive() || this.trackKinds()[row] !== 'audio') return undefined;
    this.updateActiveTimelines(timelines =>
      timelines.map((track, i) =>
        i === row
          ? [
              ...track,
              {
                id,
                kind: 'audio',
                name: audioName(source),
                start: Math.ceil(trackEnd(track as Placed[])),
                duration: 0,
                trimStart: 0,
                trimEnd: 0,
                volume: 1,
                source,
              } satisfies AudioItem,
            ]
          : track,
      ),
    );
    this.selectItemById(id);
    return id;
  }

  /**
   * The file of an audio item was loaded: a new item (duration 0) gets the file's length; an
   * imported item whose trims no longer fit the file is cut to it.
   */
  setAudioLength(id: string, frames: number): void {
    const item = this.#findInAll(id);
    if (!item || item.kind !== 'audio' || frames <= 0) return;
    const trimStart = Math.min(item.trimStart, frames - 1);
    const visible =
      item.duration === 0 ? frames - trimStart : Math.min(item.duration, frames - trimStart);
    const trimEnd = Math.max(0, frames - trimStart - visible);
    if (visible === item.duration && trimStart === item.trimStart && trimEnd === item.trimEnd) {
      return;
    }
    const loaded: AudioItem = { ...item, duration: visible, trimStart, trimEnd };
    let changed = loaded;
    this.sequences.update(seqs =>
      seqs.map(s => ({
        ...s,
        timelines: s.timelines.map(row => {
          if (!row.some(it => it.id === id)) return row;
          // the item may now overlap its neighbours (several were added before they loaded)
          const others = row.filter(it => it.id !== id) as Placed[];
          const start = firstFreeStart(others, visible, loaded.start);
          changed = { ...loaded, start };
          return this.#sorted([...others, changed] as TimelineItem[]);
        }),
      })),
    );
    if (this.selectedItem()?.id === id) this.selectedItem.set(changed);
  }

  /** Finds an item in any sequence (audio loads may finish after a switch). */
  #findInAll(id: string): TimelineItem | undefined {
    for (const s of this.sequences()) {
      for (const row of s.timelines) {
        const found = row.find(it => it.id === id);
        if (found) return found;
      }
    }
    return undefined;
  }

  /** items whose trims are content (animation frames or audio frames) */
  #hasContent(item: TimelineItem): item is Sequence | AudioItem {
    return item.kind === 'sequence' || item.kind === 'audio';
  }

  /**
   * Moves an item to `start` in track `row` (also another track): the start is limited by the
   * neighbours there (see placeItem). Returns false, changing nothing, when it does not fit.
   */
  moveItem(id: string, row: number, start: number): boolean {
    if (this.isIIIFActive()) return false;
    const from = this.rowOf(id);
    const item = this.#find(id);
    const timelines = this.timelines();
    if (from === -1 || !item || !timelines[row]) return false;
    if (!this.canHold(row, item)) return false;
    const placed = placeItem(timelines[row] as Placed[], item.duration, start, id);
    if (placed === null) return false;
    const moved = { ...item, start: placed } as TimelineItem;
    this.updateActiveTimelines(ts =>
      ts.map((t, i) => {
        const without = i === from ? t.filter(it => it.id !== id) : t;
        return i === row ? this.#sorted([...without, moved]) : without;
      }),
    );
    this.selectedItem.set(moved);
    return true;
  }

  /** End of the item before and start of the item after `id` in its track. */
  #neighbours(id: string): Neighbours {
    const track = (this.timelines()[this.rowOf(id)] ?? []) as Placed[];
    const index = track.findIndex(item => item.id === id);
    const previous = track[index - 1];
    const next = track[index + 1];
    return {
      previousEnd: previous ? previous.start + previous.duration : 0,
      nextStart: next ? next.start : Infinity,
    };
  }

  /** Where an item would lie with one edge dragged to `wanted` (null: no room). */
  trimPreview(id: string, edge: Edge, wanted: number): TrimResult | null {
    if (this.isIIIFActive()) return null;
    const item = this.#find(id);
    if (!item || (!this.#hasContent(item) && item.kind !== 'spacer')) return null;
    return trimEdge(item, edge, wanted, this.#neighbours(id), this.#hasContent(item));
  }

  /** Drags one edge of an item; false when nothing changes. */
  trimItem(id: string, edge: Edge, wanted: number): boolean {
    const trimmed = this.trimPreview(id, edge, wanted);
    const item = this.#find(id);
    if (!trimmed || !item) return false;
    if (
      trimmed.start === item.start &&
      trimmed.duration === item.duration &&
      (!this.#hasContent(item) ||
        (trimmed.trimStart === item.trimStart && trimmed.trimEnd === item.trimEnd))
    ) {
      return false;
    }
    const changed = this.#hasContent(item)
      ? { ...item, ...trimmed }
      : { ...item, start: trimmed.start, duration: trimmed.duration };
    this.updateActiveTimelines(timelines =>
      timelines.map(row => row.map(it => (it.id === id ? (changed as TimelineItem) : it))),
    );
    this.selectItemById(id);
    return true;
  }

  /** Whether the item can be split at `at` (a frame on each side). */
  canSplit(id: string, at: number): boolean {
    if (this.isIIIFActive()) return false;
    const item = this.#find(id);
    if (!item || (!this.#hasContent(item) && item.kind !== 'spacer')) return false;
    return splitAt(item, at, this.#hasContent(item)) !== null;
  }

  /** Splits an item at `at` into two; the second part gets a new id and is selected. */
  splitItem(id: string, at: number): boolean {
    if (!this.canSplit(id, at)) return false;
    const item = this.#find(id)!;
    const [first, second] = splitAt(item, at, this.#hasContent(item))!;
    const part = (values: TrimResult, partId: string) =>
      (this.#hasContent(item)
        ? { ...item, ...values, id: partId }
        : { ...item, id: partId, start: values.start, duration: values.duration }) as TimelineItem;
    const secondId = uuid();
    this.updateActiveTimelines(timelines =>
      timelines.map(row =>
        row.flatMap(it => (it.id === id ? [part(first, id), part(second, secondId)] : [it])),
      ),
    );
    this.selectItemById(secondId);
    return true;
  }

  /** Moves an item within its track by `delta` frames; it stops at its neighbours, never jumps one. */
  nudgeItem(id: string, delta: number): void {
    if (this.isIIIFActive()) return;
    const item = this.#find(id);
    if (!item || !('start' in item)) return;
    const row = this.rowOf(id);
    const track = this.timelines()[row] as Placed[];
    const index = track.findIndex(it => it.id === id);
    const previous = track[index - 1];
    const next = track[index + 1];
    const min = previous ? Math.ceil(previous.start + previous.duration) : 0;
    const max = next ? Math.floor(next.start - item.duration) : Infinity;
    const start = Math.max(min, Math.min(max, Math.round(item.start + delta)));
    if (start === item.start) return;
    const moved = { ...item, start } as TimelineItem;
    this.updateActiveTimelines(ts =>
      ts.map((t, i) => (i === row ? this.#sorted(t.map(it => (it.id === id ? moved : it))) : t)),
    );
    this.selectedItem.set(moved);
  }

  /** Whether an item fits in its track at exactly `start` with `duration` (edit dialog). */
  canPlace(id: string, start: number, duration: number): boolean {
    const row = this.rowOf(id);
    if (row === -1 || start < 0 || !Number.isInteger(start)) return false;
    return placeItem(this.timelines()[row] as Placed[], duration, start, id) === start;
  }

  /** The track index of an item in the active sequence, -1 if none. */
  rowOf(id: string): number {
    return this.timelines().findIndex(t => t.some(it => it.id === id));
  }

  /** Selects the current item with this id (not a possibly stale object of an old render). */
  selectItemById(id: string): void {
    const item = this.#find(id);
    if (item) this.selectedItem.set(item);
  }

  /** The current version of the selected item (the signal may hold an older object). */
  currentSelectedItem(): TimelineItem | undefined {
    const selected = this.selectedItem();
    return selected ? (this.#find(selected.id) ?? selected) : undefined;
  }

  #find(id: string): TimelineItem | undefined {
    return this.timelines()
      .flat()
      .find(it => it.id === id);
  }

  #sorted(track: TimelineItem[]): TimelineItem[] {
    return [...track].sort((a, b) => ('start' in a ? a.start : 0) - ('start' in b ? b.start : 0));
  }

  removeTimeline(index: number) {
    if (this.isIIIFActive()) return;
    const removed = this.timelines()[index] ?? [];
    this.updateActiveTracks((tracks, kinds) => {
      const nextTracks = tracks.filter((_, i) => i !== index);
      const nextKinds = kinds.filter((_, i) => i !== index);
      return nextTracks.length === 0
        ? { tracks: [[]], kinds: ['animation'] }
        : { tracks: nextTracks, kinds: nextKinds };
    });
    if (this.selectedItem() && removed.some(it => it.id === this.selectedItem()!.id)) {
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
    const imported: NamedSequence[] = data.map(seq => {
      const rows = seq.timelines.map(
        row =>
          // files written before items had a start are packed back to back
          normalizeTrack(
            row.flatMap((item): Placed[] => {
              if (item.kind === 'audio') {
                const clean = normalizeAudioItem(item);
                return clean ? [{ ...clean, id: uuid() }] : [];
              }
              return [
                item.kind === 'sequence'
                  ? (() => {
                      const animationGroup = groups.find(g => g.name === item.name);
                      // files written before items had a speed play at 1×
                      const speed = normalizeSpeed(item.speed);
                      const length = animationGroup ? animationGroup.to - animationGroup.from : 0;
                      const { trimStart, trimEnd } = normalizeTrims(
                        item.trimStart,
                        item.trimEnd,
                        animationGroup ? length : undefined,
                        speed,
                      );
                      return {
                        ...item,
                        id: uuid(),
                        animationGroup,
                        holdEndState: item.holdEndState ?? false,
                        // files written before items had a direction play forwards
                        reverse: item.reverse ?? false,
                        speed,
                        trimStart,
                        trimEnd,
                        duration: animationGroup
                          ? speedDuration(length - trimStart - trimEnd, speed)
                          : item.duration,
                      };
                    })()
                  : {
                      // ponytail: same as sequence above
                      ...item,
                      id: uuid(),
                    },
              ];
            }),
          ) as TimelineItem[],
      );
      const clean = cleanTracks(rows, trackKindsFor(seq.trackKinds, rows.length));
      return { id: uuid(), name: seq.name, trackKinds: clean.kinds, timelines: clean.rows };
    });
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
}
