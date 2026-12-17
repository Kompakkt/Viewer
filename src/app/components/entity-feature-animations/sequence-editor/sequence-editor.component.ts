import {
  Component,
  DestroyRef,
  computed,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  Pipe,
  PipeTransform,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FluentPipe } from 'src/app/pipes/fluent.pipe';
import { ProcessingService } from 'src/app/services/processing/processing.service';
import { OverlayService } from 'src/app/services/overlay/overlay.service';
import {
  SequenceEditorService,
  TimelineItem,
  type AudioItem,
  type AudioSource,
  type TrackKind,
} from 'src/app/services/sequence-editor.service';
import { SequenceAudioService } from 'src/app/services/audio/sequence-audio.service';
import { pickAudioFile } from 'src/app/services/audio/pick-audio-file';
import { pxToUnits } from 'src/app/services/playback/playback-math';
import { placeItem, snapStart, type Placed } from 'src/app/services/playback/track-math';
import type { Edge } from 'src/app/services/playback/trim-math';
import { PlaybackControllerService } from 'src/app/services/playback/playback-controller.service';
import { MatIconModule } from '@angular/material/icon';
import {
  ButtonComponent,
  InputComponent,
  MenuComponent,
  MenuOptionComponent,
  SelectComponent,
  TooltipDirective,
} from '@kompakkt/komponents';
import { MatDialog } from '@angular/material/dialog';
import { IIIFImportService } from 'src/app/iiif/import.service';
import {
  isIIIFItem,
  rowGroup,
  timingChange,
  type IIIFTimelineItem,
} from 'src/app/iiif/iiif-sequence';
import { SequenceRulerComponent } from './sequence-ruler/sequence-ruler.component';
import { TimelinePlayerService } from 'src/app/iiif/timeline-player.service';
import {
  DialogConfirmComponent,
  type ConfirmDialogData,
} from '../../dialogs/dialog-confirm/dialog-confirm.component';
import { setDuration } from 'src/app/iiif/timing-edit';
import {
  EditTimelineItemDialogComponent,
  type EditTimelineItemResult,
} from '../edit-timeline-item-dialog/edit-timeline-item-dialog.component';
import { AddAudioDialogComponent } from '../add-audio-dialog/add-audio-dialog.component';
import { firstValueFrom } from 'rxjs';

/** pointer movement before a press becomes a drag */
const DRAG_THRESHOLD_PX = 4;
/** distance within which a dragged item snaps to an edge or the playhead */
const SNAP_PX = 8;

/** An item being dragged: where it was grabbed and where it would land (null: no room there) */
type ItemDrag = {
  id: string;
  duration: number;
  startAtDown: number;
  xAtDown: number;
  yAtDown: number;
  moved: boolean;
  row: number;
  start: number | null;
  /** what the drag does: move the item, or trim it at one edge */
  mode: 'move' | Edge;
  /** end of the item when the drag began */
  endAtDown: number;
  /** the dragged edge's wanted position (trim modes), applied on release */
  wanted: number;
};

/** CSS width of one view of the timeline: what numFramesInView (or secondsInView) spans */
const VIEW_WIDTH = '(100vw - var(--sidebar-width) - 32px)';

@Pipe({ name: 'framesToWidth' })
class FramesToWidthPipe implements PipeTransform {
  transform(frames: number, numFramesInView: number): string {
    return `calc(${VIEW_WIDTH} * ${frames} / ${numFramesInView})`;
  }
}

/** Seconds as shown on IIIF items, to a tenth. */
@Pipe({ name: 'seconds' })
class SecondsPipe implements PipeTransform {
  transform(value: number): string {
    return String(Math.round(value * 10) / 10);
  }
}

/** fluent key of an IIIF row's group */
const groupKey = (row: TimelineItem[]) => {
  switch (rowGroup(row)) {
    case 'Models':
      return 'k_sequence-editor-group-models';
    case 'Lights':
      return 'k_sequence-editor-group-lights';
    case 'Audio':
      return 'k_sequence-editor-group-audio';
    case 'Comments':
      return 'k_sequence-editor-group-comments';
    default:
      return 'k_sequence-editor-group-interactions';
  }
};

@Component({
  selector: 'app-sequence-editor',
  imports: [
    FluentPipe,
    FramesToWidthPipe,
    SecondsPipe,
    MatIconModule,
    ButtonComponent,
    InputComponent,
    MenuComponent,
    MenuOptionComponent,
    SelectComponent,
    TooltipDirective,
    SequenceRulerComponent,
  ],
  templateUrl: './sequence-editor.component.html',
  host: { '(document:keydown.escape)': 'cancelDrag()' },

  styleUrl: './sequence-editor.component.scss',
})
export class SequenceEditorComponent {
  #overlay = inject(OverlayService);
  #dialog = inject(MatDialog);
  #processing = inject(ProcessingService);
  service = inject(SequenceEditorService);
  playback = inject(PlaybackControllerService);
  audio = inject(SequenceAudioService);
  // a drag cut short by destroying the editor must not leave scrubbing on
  #unscrub = inject(DestroyRef).onDestroy(() => this.playback.setScrubbing(false));
  isAnimationMode = computed(() => this.#overlay.sidenav()?.mode === 'animations');
  isVisible = computed(
    () =>
      this.#overlay.sidenav()?.open &&
      this.isAnimationMode() &&
      this.#processing.mode() === 'annotation',
  );
  iiif = inject(IIIFImportService);
  player = inject(TimelinePlayerService);
  isIIIFItem = isIIIFItem;
  rowGroup = rowGroup;

  /** the IIIF sequence is active: seconds, IIIF player, edits through editTiming */
  isIIIF = this.service.isIIIFActive;
  iiifDuration = computed(() => this.service.activeSequence()?.iiif?.duration);
  /** zoom of the IIIF sequence; undefined: its duration */
  secondsInView = signal<number | undefined>(undefined);
  numFramesInView = signal(1000);
  /** frames (normal sequences) or seconds (IIIF sequence) across the visible width */
  unitsInView = computed(() =>
    this.isIIIF() ? (this.secondsInView() ?? this.iiifDuration() ?? 10) : this.numFramesInView(),
  );

  /** units the ruler spans: the IIIF duration, or the sequence's length but at least one view */
  rulerEnd = computed(() =>
    this.isIIIF()
      ? (this.iiifDuration() ?? 0)
      : Math.max(this.playback.length(), this.unitsInView()),
  );

  /** a duration in frames as shown on an item (fractional at speeds other than 1×) */
  roundFrames(frames: number): number {
    return Math.round(frames * 100) / 100;
  }

  /** time and length next to the transport buttons */
  timeReadout = computed(() => {
    if (this.isIIIF()) {
      return `${this.player.time().toFixed(1)} / ${(this.iiifDuration() ?? 0).toFixed(1)} s`;
    }
    const time = this.playback.time();
    const seconds = (time / this.playback.fps()).toFixed(1);
    return `${Math.round(time)} / ${Math.round(this.playback.length())} · ${seconds} s`;
  });
  isPlaying = computed(() =>
    this.isIIIF() ? this.player.playing() : this.playback.transport() === 'playing',
  );
  isStopped = computed(() =>
    this.isIIIF()
      ? !this.player.playing() && this.player.time() === 0
      : this.playback.transport() === 'stopped',
  );
  canEdit = computed(() => {
    const item = this.service.selectedItem();
    if (!item) return false;
    if (item.kind === 'iiif-comment' && item.locked) return false;
    if (item.kind === 'spacer' && item.rowOf?.locked) return false;
    return true;
  });

  readonly #minFrames = 100;
  readonly #maxFrames = 5000;

  _invisibleStopRef = effect(() => {
    const visible = this.isVisible();
    const iiif = this.isIIIF();
    if (visible) return;
    untracked(() => {
      if (iiif) this.player.pause();
      else if (this.playback.transport() !== 'stopped') this.playback.stop();
    });
  });

  _resetZoom = effect(() => {
    this.iiifDuration();
    untracked(() => this.secondsInView.set(undefined));
  });

  /** Only one player runs: switching sequences stops or pauses the other one. */
  _switchPlayers = effect(() => {
    const iiif = this.isIIIF();
    untracked(() => {
      if (iiif && this.playback.transport() !== 'stopped') this.playback.stop();
      if (!iiif) this.player.pause();
    });
  });

  play() {
    if (this.isIIIF()) this.player.play();
    else {
      this.player.pause();
      this.playback.play();
    }
  }

  /** Plays the (non-IIIF) sequence backwards; the IIIF timeline has no backwards playback. */
  playReverse() {
    this.player.pause();
    this.playback.playReverse();
  }

  pause() {
    if (this.isIIIF()) this.player.pause();
    else this.playback.pause();
  }

  stop() {
    if (this.isIIIF()) this.player.stop();
    else this.playback.stop();
  }

  /**
   * Per row of the IIIF sequence: its label (its item's name) and, where it starts a new group
   * (Models, Lights, …), the fluent key of that group's heading.
   */
  iiifRowHeaders = computed(() => {
    const rows = this.service.timelines();
    return rows.map((row, index) => ({
      label: row.find(item => item.kind !== 'spacer')?.name ?? '',
      group: index === 0 || rowGroup(row) !== rowGroup(rows[index - 1]) ? groupKey(row) : undefined,
    }));
  });

  /** text of the duration field: follows the scene's duration, holds what is typed until applied */
  iiifDurationText = linkedSignal(() => String(this.iiifDuration() ?? ''));

  /**
   * Applies the typed duration (at least 0.1 s). The field then shows the scene's duration again:
   * the new one once the edit is applied, the unchanged one after an invalid value.
   */
  applyIIIFDuration() {
    const text = this.iiifDurationText();
    const seconds = Number(text);
    if (text.trim() !== '' && seconds >= 0.1) {
      this.iiif.editTiming(timing => setDuration(timing, seconds));
    }
    this.iiifDurationText.set(String(this.iiifDuration() ?? ''));
  }

  async removeIIIFTimeline() {
    const ref = this.#dialog.open<DialogConfirmComponent, ConfirmDialogData, boolean>(
      DialogConfirmComponent,
      { data: { message: 'k_sequence-editor-iiif-remove-timeline-confirm' } },
    );
    if (await firstValueFrom(ref.afterClosed())) this.iiif.removeTimeline();
  }

  /** CSS width of one view of the timeline, measured by the probe in the template */
  viewWidthCss = `calc${VIEW_WIDTH}`;
  private viewWidthProbe = viewChild<ElementRef<HTMLElement>>('viewWidthProbe');
  readonly drag = signal<ItemDrag | null>(null);
  /** Set after a drag: the click that follows it must not select or seek. */
  #suppressClick = false;

  /** Click on an item: selects the current object with its id, except right after a drag. */
  onItemClick(item: TimelineItem): void {
    if (this.#suppressClick) {
      this.#suppressClick = false;
      return;
    }
    if (item.kind === 'audio' && this.audio.states().get(item.id)?.status === 'missing') {
      void this.chooseMissingFile(item);
    }
    this.service.selectItemById(item.id);
  }

  /** Adds a track of `kind` (the add-track buttons are only shown for Kompakkt sequences). */
  addTrack(kind: TrackKind): void {
    if (this.service.canAddTrack(kind)) this.service.addTimeline(kind);
  }

  /** Asks for a link or a local file and adds it as an audio item at the end of track `row`. */
  async addAudio(row: number) {
    const ref = this.#dialog.open<AddAudioDialogComponent, void, AudioSource | undefined>(
      AddAudioDialogComponent,
    );
    const source = await firstValueFrom(ref.afterClosed());
    if (source) this.service.addAudioItem(row, source);
  }

  /**
   * A click on an item whose local file is missing asks for that file. The file is re-wrapped
   * under the item's stored name so every item with that name uses it, even a renamed copy.
   */
  async chooseMissingFile(item: AudioItem) {
    if (item.source.kind !== 'file') return;
    const name = item.source.name;
    const file = await pickAudioFile();
    if (file) this.audio.provideFile(new File([file], name, { type: file.type }));
  }

  /** the volume of an audio item in whole percent */
  volumePercent(item: AudioItem): number {
    return Math.round(item.volume * 100);
  }

  onItemPointerDown(event: PointerEvent, item: TimelineItem): void {
    this.#suppressClick = false;
    if (this.isIIIF() || event.button !== 0 || !('start' in item)) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const edge = (event.target as HTMLElement).closest<HTMLElement>('.trim-handle')?.dataset[
      'edge'
    ];
    this.drag.set({
      id: item.id,
      duration: item.duration,
      startAtDown: item.start,
      xAtDown: event.clientX,
      yAtDown: event.clientY,
      moved: false,
      row: this.service.rowOf(item.id),
      start: item.start,
      mode: edge === 'left' || edge === 'right' ? edge : 'move',
      endAtDown: item.start + item.duration,
      wanted: item.start,
    });
  }

  onItemPointerMove(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag) return;
    const dx = event.clientX - drag.xAtDown;
    const dy = event.clientY - drag.yAtDown;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    const units = (px: number) => pxToUnits(px, this.#viewWidth(), this.unitsInView());
    if (drag.mode !== 'move') {
      let wanted = (drag.mode === 'left' ? drag.startAtDown : drag.endAtDown) + units(dx);
      if (!event.shiftKey) {
        wanted = snapStart(wanted, 0, this.#snapTargets(drag.id), units(SNAP_PX));
      }
      const trimmed = this.service.trimPreview(drag.id, drag.mode, wanted);
      this.drag.set({
        ...drag,
        moved: true,
        wanted,
        start: trimmed?.start ?? null,
        duration: trimmed?.duration ?? drag.duration,
      });
      return;
    }
    const rowEl = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('.timeline[data-row]');
    const row = rowEl ? Number(rowEl.dataset['row']) : drag.row;
    // a track that cannot hold the item (audio vs. animation) keeps it on its previous track
    const item = this.service
      .timelines()
      .flat()
      .find(it => it.id === drag.id);
    const target = item && this.service.canHold(row, item) ? row : drag.row;
    let wanted = drag.startAtDown + units(dx);
    if (!event.shiftKey) {
      wanted = snapStart(wanted, drag.duration, this.#snapTargets(drag.id), units(SNAP_PX));
    }
    const track = (this.service.timelines()[target] ?? []) as Placed[];
    this.drag.set({
      ...drag,
      moved: true,
      row: target,
      start: placeItem(track, drag.duration, wanted, drag.id),
    });
  }

  onItemPointerUp(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag) return;
    (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    this.drag.set(null);
    if (drag.moved) {
      this.#suppressClick = true;
      // the click (if any) follows in the same task; touch drags send none
      setTimeout(() => (this.#suppressClick = false));
    }
    if (!drag.moved || drag.start === null) return;
    if (drag.mode === 'move') this.service.moveItem(drag.id, drag.row, drag.start);
    else this.service.trimItem(drag.id, drag.mode, drag.wanted);
  }

  /** Escape: the item stays where it was. */
  cancelDrag(): void {
    this.drag.set(null);
  }

  /** Arrow keys move the item by a frame, with Shift by 10; S splits it at the playhead. */
  onItemKeyDown(event: KeyboardEvent, item: TimelineItem): void {
    if (this.isIIIF()) return;
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    if (!modified && (event.key === 's' || event.key === 'S')) {
      event.preventDefault();
      this.service.splitItem(item.id, this.playback.time());
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    this.service.nudgeItem(item.id, event.key === 'ArrowLeft' ? -step : step);
  }

  /** Edges of all other items, the playhead and 0. */
  #snapTargets(id: string): number[] {
    const edges = (this.service.timelines().flat() as Placed[])
      .filter(item => item.id !== id)
      .flatMap(item => [item.start, item.start + item.duration]);
    return [0, this.playback.time(), ...edges];
  }

  /** pixels of one view of the timeline (as wide as FramesToWidthPipe makes unitsInView) */
  #viewWidth = signal(0);
  _observeViewWidth = effect(onCleanup => {
    const probe = this.viewWidthProbe()?.nativeElement;
    if (!probe) return;
    const observer = new ResizeObserver(([entry]) => this.#viewWidth.set(entry.contentRect.width));
    observer.observe(probe);
    onCleanup(() => observer.disconnect());
  });

  zoomIn(): void {
    if (this.isIIIF()) {
      this.secondsInView.set(Math.max(1, this.unitsInView() / 1.4));
      return;
    }
    this.numFramesInView.update(v => Math.max(this.#minFrames, Math.round(v / 1.4)));
  }

  zoomOut(): void {
    if (this.isIIIF()) {
      this.secondsInView.set(Math.min(3600, this.unitsInView() * 1.4));
      return;
    }
    this.numFramesInView.update(v => Math.min(this.#maxFrames, Math.round(v * 1.4)));
  }

  /**
   * A click on an empty spot of a row (any spot of an IIIF row) moves the playhead there. Pixels
   * become frames or seconds through the measured width of one view, not the row's width: rows
   * can be wider than the view (zoomed in).
   */
  onRowClick(event: MouseEvent): void {
    if (this.#suppressClick) {
      this.#suppressClick = false;
      return;
    }
    if (!this.isIIIF() && (event.target as HTMLElement).closest('.item')) return;
    const rowEl = event.currentTarget as HTMLElement;
    const rect = rowEl.getBoundingClientRect();
    const x = event.clientX - rect.left - rowEl.clientLeft;
    this.seekTo(pxToUnits(x, this.#viewWidth(), this.unitsInView()));
  }

  /** The ruler's drag starts or ends: scrubbing is silent. */
  scrubbing(on: boolean): void {
    if (!this.isIIIF()) this.playback.setScrubbing(on);
  }

  /** Moves the playhead: frames for a normal sequence, seconds for the IIIF sequence. */
  seekTo(units: number): void {
    if (this.isIIIF()) {
      this.player.seek(Math.max(0, Math.min(units, this.iiifDuration() ?? 0)));
      return;
    }
    // The IIIF player and the sequence playback must not run at the same time.
    this.player.pause();
    this.playback.seek(units);
  }

  isTimelineContainerScrollable = computed(() => {
    const longest = this.isIIIF()
      ? Math.max(
          0,
          ...this.service.timelines().map(t => t.reduce((sum, it) => sum + it.duration, 0)),
        )
      : this.playback.length();
    return longest > this.unitsInView();
  });

  async editItem() {
    const item = this.service.currentSelectedItem();
    if (!item || !this.canEdit()) return;
    const ref = this.#dialog.open<
      EditTimelineItemDialogComponent,
      TimelineItem,
      EditTimelineItemResult
    >(EditTimelineItemDialogComponent, { data: item });
    const result = await firstValueFrom(ref.afterClosed());
    if (!result) return;
    if ('iiif' in result) {
      const change = timingChange(item as IIIFTimelineItem, result.iiif);
      if (change) this.iiif.editTiming(change);
      return;
    }
    this.service.updateItem(result);
  }

  /** the playhead lies at least a frame inside the selected item */
  canSplit = computed(() => {
    const item = this.service.selectedItem();
    return !!item && this.service.canSplit(item.id, this.playback.time());
  });

  splitItem() {
    const item = this.service.currentSelectedItem();
    if (item) this.service.splitItem(item.id, this.playback.time());
  }

  duplicateItem() {
    const item = this.service.currentSelectedItem();
    if (!item) return;
    this.service.duplicateItem(item);
  }

  removeItem() {
    const item = this.service.selectedItem();
    if (!item) return;
    this.service.removeItem(item);
  }

  importTimeline(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = () => {
      const file = [...(input.files ?? [])].at(0);
      if (!file) return;
      void file.text().then(text => {
        try {
          this.service.deserializeOrMerge(text);
        } catch {
          console.warn('Import failed: malformed or incompatible file');
        }
      });
    };
    input.click();
  }

  exportActiveSequence(): void {
    const data = this.service.serializeActive();
    const seq = this.service.sequences().find(s => s.id === this.service.activeSequenceId());
    const name = seq?.name ?? 'sequence';
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kompakkt-sequence-${name}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  exportAllSequences(): void {
    const data = this.service.serialize();
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kompakkt-sequences-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  onNameInput(name: string): void {
    this.service.renameSequence(this.service.activeSequenceId(), name);
  }

  addSequence(): void {
    this.service.addSequence();
  }

  deleteSequence(): void {
    this.service.removeSequence(this.service.activeSequenceId());
  }
}
