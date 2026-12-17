import { computed, effect, Service, inject, signal } from '@angular/core';
import { AnimationGroup } from '@babylonjs/core';
import { AnimationService } from '../animation/animation.service';
import { SequenceEditorService, TimelineItem } from '../sequence-editor.service';
import { Direction, itemFrameRange, stepCursorsBackwards } from './playback-math';

export type TransportState = 'stopped' | 'playing' | 'paused';

type ItemSpan = { item: TimelineItem; startFrame: number; endFrame: number };

@Service()
export class PlaybackControllerService {
  #animation = inject(AnimationService);
  #seq = inject(SequenceEditorService);

  readonly fps = signal(60);
  readonly loop = signal(false);
  /** direction of the running (or last) playback */
  readonly direction = signal<Direction>(1);
  readonly transport = signal<TransportState>('stopped');
  readonly cursors = signal<number[]>([]);
  readonly rowTotals = computed(() =>
    this.#seq.timelines().map(row => row.reduce((s, it) => s + it.duration, 0)),
  );

  private rafHandle: number | null = null;
  private lastTimestamp: number | null = null;
  private playingRowItem: (string | null)[] = [];
  /** Direction in which the item in playingRowItem was dispatched, per row. */
  private playingRowDirection: Direction[] = [];
  private lastRowFingerprint = '';

  constructor() {
    this.#animation.registerBeforePlayHook(() => {
      if (this.transport() !== 'stopped') this.stop();
    });

    effect(() => {
      const timelines = this.#seq.timelines();
      const fingerprint = this.fingerprint(timelines);
      const structural = fingerprint !== this.lastRowFingerprint;
      this.lastRowFingerprint = fingerprint;
      if (this.transport() !== 'stopped' && structural) {
        this.stop();
        return;
      }
      if (this.transport() === 'stopped') {
        this.cursors.set(timelines.map(() => 0));
        this.playingRowItem = timelines.map(() => null);
      }
    });
  }

  play(): void {
    this.start(1);
  }

  /** Plays backwards: from the current playhead, or from the end when stopped or at the start. */
  playReverse(): void {
    this.start(-1);
  }

  private start(direction: Direction): void {
    this.#animation.stop();
    this.cancelRaf();
    this.direction.set(direction);
    const totals = this.rowTotals();
    const fresh = this.transport() === 'stopped';
    if (direction === 1 && (fresh || this.playheadAtEnd())) {
      this.cursors.set(totals.map(() => 0));
      this.playingRowItem = totals.map(() => null);
    }
    if (direction === -1 && (fresh || this.playheadAtStart())) {
      this.cursors.set(totals.slice());
      this.playingRowItem = totals.map(() => null);
    }
    const timelines = this.#seq.timelines();
    const cursors = this.cursors();
    for (let r = 0; r < timelines.length; r++) {
      if (!this.isRowRunning(r, cursors[r] ?? 0)) continue;
      const span = this.spanAt(r, cursors[r]);
      this.dispatchItemChange(r, cursors[r], span);
    }
    this.transport.set('playing');
    this.lastTimestamp = null;
    this.rafHandle = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (this.transport() !== 'playing') return;
    this.forEachActiveSequence(group => group.pause());
    this.cancelRaf();
    this.transport.set('paused');
  }

  stop(): void {
    this.forEachActiveSequence(group => {
      group.stop();
      try {
        group.reset();
      } catch {
        // reset can throw on disposed groups; safe to ignore
      }
    });
    this.playingRowItem = this.#seq.timelines().map(() => null);
    this.cursors.set(this.rowTotals().map(() => 0));
    this.cancelRaf();
    this.transport.set('stopped');
  }

  seekRow(row: number, frame: number): void {
    const totals = this.rowTotals();
    const clamped = Math.max(0, Math.min(frame, totals[row] ?? 0));
    this.stopPrev(row);
    const next = this.cursors().slice();
    while (next.length <= row) next.push(0);
    next[row] = clamped;
    this.cursors.set(next);
    if (this.transport() === 'playing') {
      if (!this.isRowRunning(row, clamped)) {
        this.playingRowItem[row] = null;
        return;
      }
      const span = this.spanAt(row, clamped);
      this.dispatchItemChange(row, clamped, span);
    }
  }

  toggleLoop(v = !this.loop()): void {
    this.loop.set(v);
  }

  setFps(v: number): void {
    this.fps.set(Math.max(1, v));
    if (this.transport() !== 'playing') return;
    this.forEachActiveSequence(group => {
      const nativeFps = group.targetedAnimations.at(0)?.animation.framePerSecond ?? 60;
      for (const animatable of group.animatables) {
        // Babylon stores a negative ratio for a range played backwards (from > to); keep its sign.
        animatable.speedRatio = Math.sign(animatable.speedRatio || 1) * (v / nativeFps);
      }
    });
  }

  private tick = (timestamp: number): void => {
    if (this.transport() !== 'playing') return;
    const dt = this.lastTimestamp == null ? 0 : (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    const step = dt * this.fps();
    const ended = this.direction() === 1 ? this.stepForwards(step) : this.stepBackwards(step);
    if (ended) {
      if (this.loop()) this.rewindAndContinue();
      else this.stop();
      return;
    }
    this.rafHandle = requestAnimationFrame(this.tick);
  };

  /** Moves every row towards its end; true when all rows are there. */
  private stepForwards(step: number): boolean {
    const rows = this.#seq.timelines();
    const totals = this.rowTotals();
    const next = this.cursors().slice();
    for (let r = 0; r < rows.length; r++) {
      const total = totals[r];
      let cursor = next[r] ?? 0;
      if (cursor >= total) continue;
      cursor += step;
      if (cursor >= total) cursor = total;
      this.enterItemAt(r, cursor);
      next[r] = cursor;
    }
    this.cursors.set(next);
    return next.every((c, i) => c >= totals[i]);
  }

  /** Moves the rows towards 0 (see stepCursorsBackwards); true when all rows are there. */
  private stepBackwards(step: number): boolean {
    const totals = this.rowTotals();
    const { cursors, ended } = stepCursorsBackwards(this.cursors(), totals, step);
    for (let r = 0; r < cursors.length; r++) {
      if (this.isRowRunning(r, cursors[r])) this.enterItemAt(r, cursors[r]);
    }
    this.cursors.set(cursors);
    return ended;
  }

  /** Starts the item under `cursor` when it is not the one playing in that row. */
  private enterItemAt(row: number, cursor: number): void {
    const span = this.spanAt(row, cursor);
    if (
      span.item &&
      (span.item.id !== this.playingRowItem[row] ||
        this.playingRowDirection[row] !== this.direction())
    ) {
      this.dispatchItemChange(row, cursor, span);
    }
  }

  private rewindAndContinue(): void {
    this.forEachActiveSequence(group => {
      group.stop();
      try {
        group.reset();
      } catch {
        // ignore
      }
    });
    this.playingRowItem = this.#seq.timelines().map(() => null);
    const totals = this.rowTotals();
    this.cursors.set(this.direction() === 1 ? totals.map(() => 0) : totals.slice());
    this.lastTimestamp = null;
    this.rafHandle = requestAnimationFrame(this.tick);
  }

  /** Going backwards an item covers (start, end], so look up just below the cursor. */
  private spanAt(row: number, cursor: number): ItemSpan {
    return this.itemAt(row, this.direction() === -1 ? Math.max(0, cursor - 1e-6) : cursor);
  }

  private itemAt(row: number, cursor: number): ItemSpan {
    const items = this.#seq.timelines()[row] ?? [];
    let acc = 0;
    for (const item of items) {
      if (cursor < acc + item.duration) {
        return { item, startFrame: acc, endFrame: acc + item.duration };
      }
      acc += item.duration;
    }
    const last = items.at(-1);
    return last
      ? { item: last, startFrame: acc - last.duration, endFrame: acc }
      : { item: null as never, startFrame: 0, endFrame: 0 };
  }

  private dispatchItemChange(row: number, cursor: number, span: ItemSpan): void {
    this.stopPrev(row);
    const item = span.item;
    if (!item) {
      this.playingRowItem[row] = null;
      return;
    }
    if (item.kind === 'sequence') {
      const group = item.animationGroup;
      if (!group) {
        this.playingRowItem[row] = item.id;
        this.playingRowDirection[row] = this.direction();
        return;
      }
      const nativeFps = group.targetedAnimations.at(0)?.animation.framePerSecond ?? 60;
      const speedRatio = this.fps() / nativeFps;
      // from > to plays the group backwards; the speed ratio stays positive
      const { from, to } = itemFrameRange({
        position: cursor - span.startFrame,
        duration: item.duration,
        first: group.from,
        last: group.to,
        reverse: item.reverse,
        direction: this.direction(),
      });
      group.stop();
      try {
        group.reset();
      } catch {
        // ignore
      }
      group.start(false, speedRatio, from, to);
      this.playingRowItem[row] = item.id;
      this.playingRowDirection[row] = this.direction();
    } else {
      this.playingRowItem[row] = item.id;
      this.playingRowDirection[row] = this.direction();
    }
  }

  private stopPrev(row: number): void {
    const id = this.playingRowItem[row];
    if (id == null) return;
    const timelines = this.#seq.timelines();
    const prev = timelines[row]?.find(it => it.id === id);
    if (prev?.kind === 'sequence' && prev.animationGroup) {
      prev.animationGroup.stop();
      if (!prev.holdEndState) {
        try {
          prev.animationGroup.reset();
        } catch {
          // ignore
        }
      }
    }
    this.playingRowItem[row] = null;
  }

  private playheadAtEnd(): boolean {
    const cursors = this.cursors();
    return this.rowTotals().every((total, i) => (cursors[i] ?? 0) >= total);
  }

  private playheadAtStart(): boolean {
    return this.cursors().every(cursor => cursor <= 0);
  }

  /**
   * Whether a row has an item to play at `cursor` in the current direction: forwards until its
   * end; backwards below its end (a row standing at its end waits) and above 0.
   */
  private isRowRunning(row: number, cursor: number): boolean {
    const total = this.rowTotals()[row] ?? 0;
    if (total <= 0 || cursor >= total) return false;
    return this.direction() === 1 || cursor > 0;
  }

  private cancelRaf(): void {
    if (this.rafHandle != null) cancelAnimationFrame(this.rafHandle);
    this.rafHandle = null;
    this.lastTimestamp = null;
  }

  private fingerprint(timelines: TimelineItem[][]): string {
    return timelines
      .map(row =>
        row
          .map(it => `${it.id}:${it.duration}${it.kind === 'sequence' && it.reverse ? ':r' : ''}`)
          .join(','),
      )
      .join('|');
  }

  private forEachActiveSequence(fn: (group: AnimationGroup) => void): void {
    const timelines = this.#seq.timelines();
    for (let r = 0; r < timelines.length; r++) {
      const id = this.playingRowItem[r];
      if (id == null) continue;
      const item = timelines[r]?.find(it => it.id === id);
      if (item?.kind === 'sequence' && item.animationGroup) fn(item.animationGroup);
    }
  }
}
