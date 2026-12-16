import {
  Component,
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
import { CdkDrag, CdkDragDrop, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { FluentPipe } from 'src/app/pipes/fluent.pipe';
import { ProcessingService } from 'src/app/services/processing/processing.service';
import { OverlayService } from 'src/app/services/overlay/overlay.service';
import { SequenceEditorService, TimelineItem } from 'src/app/services/sequence-editor.service';
import { pxToUnits } from 'src/app/services/playback/playback-math';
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
import { firstValueFrom } from 'rxjs';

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
    CdkDrag,
    CdkDropList,
    CdkDropListGroup,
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

  styleUrl: './sequence-editor.component.scss',
})
export class SequenceEditorComponent {
  #overlay = inject(OverlayService);
  #dialog = inject(MatDialog);
  #processing = inject(ProcessingService);
  service = inject(SequenceEditorService);
  playback = inject(PlaybackControllerService);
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
    if (!this.isIIIF() && (event.target as HTMLElement).closest('.item')) return;
    const rowEl = event.currentTarget as HTMLElement;
    const rect = rowEl.getBoundingClientRect();
    const x = event.clientX - rect.left - rowEl.clientLeft;
    this.seekTo(pxToUnits(x, this.#viewWidth(), this.unitsInView()));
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
    const timelines = this.service.timelines();
    const longest = Math.max(
      0,
      ...timelines.map(timeline => timeline.reduce((sum, item) => sum + item.duration, 0)),
    );
    const total = this.isIIIF()
      ? longest
      : timelines.reduce((sum, t) => sum + t.reduce((s, item) => s + item.duration, 0), 0);
    return total > this.unitsInView();
  });

  drop(event: CdkDragDrop<TimelineItem[]>) {
    this.service.moveItem(event);
  }

  async editItem() {
    const item = this.service.selectedItem();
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

  duplicateItem() {
    const item = this.service.selectedItem();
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
