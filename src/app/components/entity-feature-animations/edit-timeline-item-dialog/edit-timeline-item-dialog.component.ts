import { Component, computed, inject, InjectionToken, signal, WritableSignal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import {
  ButtonComponent,
  ButtonRowComponent,
  InputComponent,
  SlideToggleComponent,
} from '@kompakkt/komponents';
import type { IIIFItemEdit } from 'src/app/iiif/iiif-sequence';
import { TimelinePlayerService } from 'src/app/iiif/timeline-player.service';
import { FluentPipe } from 'src/app/pipes/fluent.pipe';
import { FormatClockPipe } from 'src/app/pipes/format-clock.pipe';
import { isValidSpeed, speedDuration } from 'src/app/services/playback/playback-math';
import { SequenceEditorService, TimelineItem } from 'src/app/services/sequence-editor.service';

/** What the dialog closes with: the changed item, or for the IIIF sequence the edit to apply */
export type EditTimelineItemResult = TimelineItem | { iiif: IIIFItemEdit };

const round = (seconds: number) => Math.round(seconds * 10) / 10;

@Component({
  selector: 'app-edit-timeline-item-dialog',
  imports: [
    FluentPipe,
    FormatClockPipe,
    InputComponent,
    SlideToggleComponent,
    ButtonComponent,
    ButtonRowComponent,
  ],
  templateUrl: './edit-timeline-item-dialog.component.html',

  styleUrl: './edit-timeline-item-dialog.component.scss',
})
export class EditTimelineItemDialogComponent {
  timelineItem = inject(MAT_DIALOG_DATA as InjectionToken<TimelineItem>);
  kind = this.timelineItem.kind;
  #ref = inject(MatDialogRef<EditTimelineItemDialogComponent, EditTimelineItemResult>);
  #player = inject(TimelinePlayerService);
  #sequences = inject(SequenceEditorService);
  /** seconds of the playhead (IIIF items) */
  playhead = computed(() => round(this.#player.time()));
  sceneDuration = computed(() => this.#player.duration() ?? 0);

  duration = signal(this.timelineItem.duration);
  holdEndState = signal(
    this.timelineItem.kind === 'sequence' ? this.timelineItem.holdEndState : false,
  );
  reverse = signal(this.timelineItem.kind === 'sequence' ? this.timelineItem.reverse : false);
  speed = signal(this.timelineItem.kind === 'sequence' ? this.timelineItem.speed : 1);
  /** the loaded animation of a sequence item (its frame numbers bound the range fields) */
  readonly group =
    this.timelineItem.kind === 'sequence' ? this.timelineItem.animationGroup : undefined;
  /** first and last animation frame the item plays (trimmed range) */
  clipFrom = signal(
    this.timelineItem.kind === 'sequence' && this.group
      ? this.group.from + this.timelineItem.trimStart
      : 0,
  );
  clipTo = signal(
    this.timelineItem.kind === 'sequence' && this.group
      ? this.group.to - this.timelineItem.trimEnd
      : 0,
  );
  validClip = computed(
    () =>
      !this.group ||
      (this.clipFrom() >= this.group.from &&
        this.clipTo() <= this.group.to &&
        this.clipTo() > this.clipFrom()),
  );
  /** animation frames the item plays at 1× (without a group: as opened) */
  #clipLength = computed(() =>
    this.group
      ? this.clipTo() - this.clipFrom()
      : this.timelineItem.kind === 'sequence'
        ? Math.round(this.timelineItem.duration * this.timelineItem.speed * 1e6) / 1e6
        : 0,
  );
  validSpeed = computed(() => this.kind !== 'sequence' || isValidSpeed(this.speed()));
  /** the duration a sequence item gets at the entered speed and range */
  speedDurationFrames = computed(() =>
    this.validSpeed() && this.validClip()
      ? speedDuration(this.#clipLength(), this.speed())
      : this.duration(),
  );
  /** spacer of an IIIF row: its duration is the start of the row's item, in seconds */
  isIIIFSpacer = this.timelineItem.kind === 'spacer' && !!this.timelineItem.rowOf;
  start = signal('start' in this.timelineItem ? this.timelineItem.start : 0);
  end = signal(
    'start' in this.timelineItem ? this.timelineItem.start + this.timelineItem.duration : 0,
  );
  always = signal(this.timelineItem.kind === 'iiif-presence' && !!this.timelineItem.always);
  time = signal<number | undefined>(
    this.timelineItem.kind === 'iiif-comment' ? this.timelineItem.time : undefined,
  );
  interval = signal(this.timelineItem.kind === 'iiif-comment' && this.timelineItem.interval);

  /** items of a normal sequence: the start and duration fit between the neighbours */
  fits = computed(
    () =>
      this.isIIIFSpacer ||
      !(this.kind === 'sequence' || this.kind === 'spacer') ||
      (this.kind === 'sequence'
        ? this.validSpeed() &&
          this.validClip() &&
          this.speedDurationFrames() >= 1 &&
          this.#sequences.canPlace(this.timelineItem.id, this.start(), this.speedDurationFrames())
        : this.duration() >= 1 &&
          this.#sequences.canPlace(this.timelineItem.id, this.start(), this.duration())),
  );

  formatFrames(n: number) {
    return Math.round(n * 100) / 100;
  }

  /** a number field: empty leaves undefined */
  numberOf(value: string): number | undefined {
    return value.trim() === '' ? undefined : Number(value);
  }

  /** a required number field: an empty or non-numeric value keeps the previous one */
  setNumber(target: WritableSignal<number>, value: string) {
    const number = Number(value);
    if (value.trim() !== '' && Number.isFinite(number)) target.set(number);
  }

  untilTheEnd() {
    this.end.set(this.sceneDuration());
  }

  cancel() {
    this.#ref.close();
  }

  save() {
    if (!this.fits()) return;
    const item = this.timelineItem;
    const range = { start: this.start(), end: this.end() };
    switch (item.kind) {
      case 'iiif-presence':
        this.#ref.close({ iiif: { kind: 'presence', range: this.always() ? undefined : range } });
        return;
      case 'iiif-comment':
        this.#ref.close({
          iiif: { kind: 'comment', time: this.time(), range: this.interval() ? range : undefined },
        });
        return;
      case 'iiif-interaction':
        this.#ref.close({ iiif: { kind: 'interaction', start: this.start() } });
        return;
      case 'spacer':
        if (this.isIIIFSpacer) {
          this.#ref.close({ iiif: { kind: 'spacer', duration: this.duration() } });
        } else {
          this.#ref.close({ ...item, start: this.start(), duration: this.duration() });
        }
        return;
      case 'sequence':
        this.#ref.close({
          ...item,
          start: this.start(),
          duration: this.speedDurationFrames(),
          speed: this.speed(),
          trimStart: this.group ? this.clipFrom() - this.group.from : item.trimStart,
          trimEnd: this.group ? this.group.to - this.clipTo() : item.trimEnd,
          holdEndState: this.holdEndState(),
          reverse: this.reverse(),
        });
    }
  }
}
