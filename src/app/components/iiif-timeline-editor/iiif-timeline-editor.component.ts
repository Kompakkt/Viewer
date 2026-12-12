import { Component, computed, inject, signal } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { IIIFImportService } from '../../iiif/import.service';
import type { IIIFTimeRange } from '../../iiif/model';
import {
  axisTicks,
  dragInstant,
  dragRange,
  percentOf,
  secondsAt,
  type DragHandle,
} from '../../iiif/timeline-axis';
import { TimelinePlayerService } from '../../iiif/timeline-player.service';
import {
  setCommentInterval,
  setCommentTime,
  setDuration,
  setInteractionTime,
  setInterval as setPresence,
  timingOf,
  timingRows,
  type IIIFSceneTiming,
  type TimingRow,
  type TimingRowKind,
} from '../../iiif/timing-edit';

const GROUPS: { kind: TimingRowKind; label: string }[] = [
  { kind: 'model', label: 'Models' },
  { kind: 'light', label: 'Lights' },
  { kind: 'audio', label: 'Audio' },
  { kind: 'comment', label: 'Comments' },
  { kind: 'interaction', label: 'Interactions' },
];

interface Drag {
  row: TimingRow;
  handle: DragHandle | 'instant';
  startX: number;
  width: number;
  range: IIIFTimeRange;
  hadRange: boolean;
  time: number;
}

/**
 * Track view of the timing of an imported IIIF Scene: one row per model, light, audio, comment
 * and timed interaction, with bars (intervals) and diamonds (instants) to drag, and a form for
 * exact values. Edits go through IIIFImportService.editTiming; dragging rebuilds on release.
 */
@Component({
  selector: 'app-iiif-timeline-editor',
  templateUrl: './iiif-timeline-editor.component.html',
  styleUrl: './iiif-timeline-editor.component.scss',
  imports: [MatIcon],
})
export class IiifTimelineEditorComponent {
  iiif = inject(IIIFImportService);
  player = inject(TimelinePlayerService);

  readonly timing = computed<IIIFSceneTiming | undefined>(() => {
    const model = this.iiif.sceneModel();
    return model ? timingOf(model) : undefined;
  });
  readonly duration = computed(() => this.timing()?.duration ?? 0);
  readonly ticks = computed(() => axisTicks(this.duration()));
  readonly groups = computed(() => {
    const model = this.iiif.sceneModel();
    const rows = model ? timingRows(model) : [];
    return GROUPS.map(group => ({
      ...group,
      rows: rows.filter(row => row.kind === group.kind),
    })).filter(group => group.rows.length);
  });
  readonly selectedId = signal<string | undefined>(undefined);
  readonly selected = computed(() =>
    this.groups()
      .flatMap(group => group.rows)
      .find(row => row.id === this.selectedId()),
  );
  /** the dragged row's interval or instant until release */
  readonly preview = signal<{ id: string; range?: IIIFTimeRange; time?: number } | undefined>(
    undefined,
  );
  #drag?: Drag;

  percent(seconds: number) {
    return percentOf(seconds, this.duration());
  }

  /** The interval of a row (bar); undefined: none (always present / no comment interval). */
  rangeOf(row: TimingRow): IIIFTimeRange | undefined {
    const preview = this.preview();
    if (preview?.id === row.id && preview.range) return preview.range;
    const timing = this.timing();
    if (!timing) return undefined;
    if (row.kind === 'comment') return timing.comments[row.id]?.during;
    if (row.kind === 'interaction') return undefined;
    return timing.during[row.id];
  }

  /** The instant of a row (diamond): a comment's time or when an interaction runs. */
  timeOf(row: TimingRow): number | undefined {
    const preview = this.preview();
    if (preview?.id === row.id && preview.time !== undefined) return preview.time;
    const timing = this.timing();
    if (!timing) return undefined;
    if (row.kind === 'comment') return timing.comments[row.id]?.time;
    if (row.kind === 'interaction') return timing.interactions[row.id]?.start;
    return undefined;
  }

  hasBar(row: TimingRow) {
    return (
      row.kind === 'model' || row.kind === 'light' || row.kind === 'audio' || !!this.rangeOf(row)
    );
  }

  hasInstant(row: TimingRow) {
    return row.kind === 'interaction' || (row.kind === 'comment' && this.timeOf(row) !== undefined);
  }

  select(row: TimingRow) {
    this.selectedId.set(row.id);
  }

  seekOnAxis(event: MouseEvent) {
    const axis = event.currentTarget as HTMLElement;
    const box = axis.getBoundingClientRect();
    this.player.seek(secondsAt(event.clientX - box.left, box.width, this.duration()));
  }

  startDrag(event: PointerEvent, row: TimingRow, handle: DragHandle | 'instant') {
    if (row.locked || this.#drag) return;
    event.stopPropagation();
    event.preventDefault();
    const track = (event.currentTarget as HTMLElement).closest('.track') as HTMLElement;
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    this.selectedId.set(row.id);
    const current = this.rangeOf(row);
    // an empty (never present) bar is only 2 px wide: its handles would pin it, so it moves as a whole
    if (current && current.start === current.end && handle !== 'instant') handle = 'move';
    this.#drag = {
      row,
      handle,
      startX: event.clientX,
      width: track.getBoundingClientRect().width,
      hadRange: !!this.rangeOf(row),
      range: this.rangeOf(row) ?? { start: 0, end: this.duration() },
      time: this.timeOf(row) ?? 0,
    };
  }

  moveDrag(event: PointerEvent) {
    const drag = this.#drag;
    if (!drag || drag.width <= 0) return;
    const delta = ((event.clientX - drag.startX) / drag.width) * this.duration();
    this.preview.set(
      drag.handle === 'instant'
        ? { id: drag.row.id, time: dragInstant(drag.time, delta, this.duration()) }
        : { id: drag.row.id, range: dragRange(drag.range, drag.handle, delta, this.duration()) },
    );
  }

  endDrag() {
    const drag = this.#drag;
    const preview = this.preview();
    this.#drag = undefined;
    this.preview.set(undefined);
    if (!drag || !preview) return;
    if (preview.time !== undefined) {
      if (preview.time !== drag.time) this.setTime(drag.row, preview.time);
      return;
    }
    const range = preview.range;
    if (!range) return;
    if (range.start === drag.range.start && range.end === drag.range.end) return;
    // a row without an interval stays "always present" unless it was really changed
    if (!drag.hadRange && range.start === 0 && range.end === this.duration()) return;
    this.setRange(drag.row, range);
  }

  setRange(row: TimingRow, range: IIIFTimeRange | undefined) {
    if (row.kind === 'comment') this.iiif.editTiming(t => setCommentInterval(t, row.id, range));
    else this.iiif.editTiming(t => setPresence(t, row.id, range));
  }

  setTime(row: TimingRow, seconds: number | undefined) {
    if (row.kind === 'interaction') {
      if (seconds !== undefined) this.iiif.editTiming(t => setInteractionTime(t, row.id, seconds));
    } else {
      this.iiif.editTiming(t => setCommentTime(t, row.id, seconds));
    }
  }

  /** Form: a start or end field changed (an empty field leaves the value as it is). */
  setRangeField(row: TimingRow, field: 'start' | 'end', input: HTMLInputElement) {
    if (input.value.trim() !== '') {
      const current = this.rangeOf(row) ?? { start: 0, end: this.duration() };
      this.setRange(row, { ...current, [field]: Number(input.value) });
    }
    input.value = this.fieldValue(this.rangeOf(row)?.[field]);
  }

  setTimeField(row: TimingRow, input: HTMLInputElement) {
    if (input.value.trim() !== '') this.setTime(row, Number(input.value));
    input.value = this.fieldValue(this.timeOf(row));
  }

  /** "Set to playhead" for the start or end of the interval. */
  setRangeTo(row: TimingRow, field: 'start' | 'end', seconds: number) {
    const current = this.rangeOf(row) ?? { start: 0, end: this.duration() };
    this.setRange(row, { ...current, [field]: seconds });
  }

  untilTheEnd(row: TimingRow) {
    const current = this.rangeOf(row) ?? { start: 0, end: this.duration() };
    this.setRange(row, { start: current.start, end: this.duration() });
  }

  setDuration(input: HTMLInputElement) {
    const seconds = Number(input.value);
    if (input.value.trim() !== '' && seconds >= 0.1) {
      this.iiif.editTiming(t => setDuration(t, seconds));
    }
    input.value = this.fieldValue(this.duration());
  }

  /** What a form field shows for a model value (empty: none). */
  private fieldValue(value: number | undefined) {
    return value === undefined ? '' : String(value);
  }

  removeTimeline() {
    if (confirm('Remove the timeline? All times of this scene are removed.')) {
      this.iiif.removeTimeline();
    }
  }
}
