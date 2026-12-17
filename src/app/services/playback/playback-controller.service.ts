import { DestroyRef, computed, effect, Service, inject, signal, untracked } from '@angular/core';
import { AnimationGroup } from '@babylonjs/core';
import { AnimationService } from '../animation/animation.service';
import { SequenceAudioService } from '../audio/sequence-audio.service';
import { AUDIO_FPS } from './audio-math';
import { Sequence, SequenceEditorService, TimelineItem } from '../sequence-editor.service';
import { Direction, itemFrameRange } from './playback-math';
import { trackEnd, trackPosition, type Placed } from './track-math';

export type TransportState = 'stopped' | 'playing' | 'paused';

type ItemSpan = { item: TimelineItem; startFrame: number; endFrame: number };

@Service()
export class PlaybackControllerService {
  #animation = inject(AnimationService);
  #seq = inject(SequenceEditorService);
  #audio = inject(SequenceAudioService);
  /** the ruler is being dragged: seeks move the time but stay silent */
  #scrubbing = false;
  /** whether audio may sound: playing forwards and not scrubbing */
  #audible = () => this.direction() === 1 && !this.#scrubbing;

  readonly fps = signal(60);
  readonly loop = signal(false);
  /** direction of the running (or last) playback */
  readonly direction = signal<Direction>(1);
  readonly transport = signal<TransportState>('stopped');
  /** the one time of the sequence, in frames */
  readonly time = signal(0);
  /** where each track ends */
  readonly rowTotals = computed(() => this.#seq.timelines().map(row => trackEnd(row as Placed[])));
  /** length of the sequence: its longest track */
  readonly length = computed(() => Math.max(0, ...this.rowTotals()));
  /** where each track stands: the time, or its end when the track is shorter */
  readonly trackTimes = computed(() => {
    const time = this.time();
    return this.rowTotals().map(total => Math.min(time, total));
  });

  private rafHandle: number | null = null;
  private lastTimestamp: number | null = null;
  private playingRowItem: (string | null)[] = [];
  /** Direction in which the item in playingRowItem was dispatched, per row. */
  private playingRowDirection: Direction[] = [];
  private lastRowFingerprint = '';
  private lastTimelines: TimelineItem[][] | null = null;
  private lastSequenceId: string | null = null;
  /** groups shown at a frame by seek; Stop (and a restart) resets them */
  #posedGroups = new Set<AnimationGroup>();

  constructor() {
    this.#audio.setRate(this.fps() / AUDIO_FPS);
    // A hidden tab gets no animation frames: a sounding clip would play on past its item. On
    // return the next tick jumps the time by the hidden period (dt is not clamped) and starts the
    // clips at that time, since silence() cleared what was sounding.
    const onVisibility = () => {
      if (document.hidden) this.#audio.silence();
    };
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() =>
      document.removeEventListener('visibilitychange', onVisibility),
    );
    this.#animation.registerBeforePlayHook(() => {
      if (this.transport() !== 'stopped') this.stop();
    });

    effect(() => {
      const timelines = this.#seq.timelines();
      const fingerprint = this.fingerprint(timelines);
      const structural = fingerprint !== this.lastRowFingerprint;
      this.lastRowFingerprint = fingerprint;
      const edited = timelines !== this.lastTimelines;
      this.lastTimelines = timelines;
      const sequenceId = this.#seq.activeSequenceId();
      const switched = sequenceId !== this.lastSequenceId;
      this.lastSequenceId = sequenceId;
      const transport = this.transport();
      // Paused (e.g. after scrubbing): an edit keeps the playhead and shows the scene there again.
      if (transport === 'paused' && edited && !switched) {
        untracked(() => this.seek(this.time()));
        return;
      }
      if (transport !== 'stopped' && (structural || switched)) {
        this.stop();
        return;
      }
      if (this.transport() === 'stopped') {
        this.time.set(0);
        this.playingRowItem = timelines.map(() => null);
      }
    });
  }

  play(): void {
    this.start(1);
  }

  /** Plays backwards: from the playhead, or from the end when stopped or at the start. */
  playReverse(): void {
    this.start(-1);
  }

  private start(direction: Direction): void {
    this.#animation.stop();
    this.cancelRaf();
    this.#scrubbing = false;
    this.direction.set(direction);
    const length = this.length();
    const fresh = this.transport() === 'stopped';
    if (direction === 1 && (fresh || this.time() >= length)) this.restartAt(0);
    if (direction === -1 && (fresh || this.time() <= 0)) this.restartAt(length);
    this.dispatchRunningRows();
    this.transport.set('playing');
    if (this.#audible()) this.#audio.sync(this.time(), true, true);
    else this.#audio.silence();
    this.lastTimestamp = null;
    this.rafHandle = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (this.transport() !== 'playing') return;
    this.forEachActiveSequence(group => group.pause());
    this.cancelRaf();
    this.transport.set('paused');
    this.#audio.silence();
  }

  stop(): void {
    // all groups, not only the playing ones: items left into a gap or at a track's end keep
    // their end pose until here
    this.resetAllGroups();
    this.playingRowItem = this.#seq.timelines().map(() => null);
    this.time.set(0);
    this.#scrubbing = false;
    this.cancelRaf();
    this.transport.set('stopped');
    this.#audio.silence();
  }

  /**
   * Moves the playhead to `frame` (kept inside the sequence). The scene shows that moment: first
   * every animation group of every track is reset, then each track's poses are worked out (see
   * trackPoses) and merged: within a track the last item for a group wins, and a frame from any
   * track wins over a reset, the later track over an earlier one. While playing, each
   * track then plays on from there; otherwise playback is paused there, so Play and Play
   * backwards continue from it.
   */
  seek(frame: number): void {
    const time = Math.max(0, Math.min(frame, this.length()));
    const playing = this.transport() === 'playing';
    this.#animation.stop();
    const timelines = this.#seq.timelines();
    timelines.forEach((_, row) => this.stopPrev(row));
    // Reset every group once, so later items (and other tracks) don't keep an earlier pose.
    // Groups posed earlier are included, also those no item uses any more.
    this.resetAllGroups();
    this.time.set(time);
    // Merge the tracks: a frame from any track wins over a reset, the later track wins between
    // frames. Groups left at `null` stay reset.
    const merged = new Map<AnimationGroup, number | null>();
    this.trackTimes().forEach((trackTime, row) => {
      for (const [group, frame] of this.trackPoses(row, trackTime)) {
        if (frame !== null || !merged.has(group)) merged.set(group, frame);
      }
    });
    for (const [group, frame] of merged) {
      if (frame !== null) this.showFrame(group, frame);
    }
    if (playing) {
      this.dispatchRunningRows();
      this.lastTimestamp = null;
    } else {
      this.cancelRaf();
      this.transport.set('paused');
    }
    if (playing && this.#audible()) this.#audio.sync(time, true, true);
    else this.#audio.silence();
  }

  /** While scrubbing, seeks are silent; at its end a forward playback sounds from the playhead. */
  setScrubbing(on: boolean): void {
    if (on === this.#scrubbing) return;
    this.#scrubbing = on;
    if (on) this.#audio.silence();
    else if (this.transport() === 'playing' && this.#audible()) {
      this.#audio.sync(this.time(), true, true);
    }
  }

  toggleLoop(v = !this.loop()): void {
    this.loop.set(v);
  }

  setFps(v: number): void {
    this.fps.set(Math.max(1, v));
    // setPlaybackRate keeps the position, so no restart is needed
    this.#audio.setRate(this.fps() / AUDIO_FPS);
    if (this.transport() !== 'playing') return;
    const timelines = this.#seq.timelines();
    this.playingRowItem.forEach((id, row) => {
      const item = timelines[row]?.find(it => it.id === id);
      if (item?.kind !== 'sequence' || !item.animationGroup) return;
      const group = item.animationGroup;
      const nativeFps = group.targetedAnimations.at(0)?.animation.framePerSecond ?? 60;
      for (const animatable of group.animatables) {
        // Babylon stores a negative ratio for a range played backwards (from > to); keep its sign.
        animatable.speedRatio =
          Math.sign(animatable.speedRatio || 1) * (v / nativeFps) * item.speed;
      }
    });
  }

  private tick = (timestamp: number): void => {
    if (this.transport() !== 'playing') return;
    const dt = this.lastTimestamp == null ? 0 : (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    const direction = this.direction();
    const length = this.length();
    const time = Math.max(0, Math.min(length, this.time() + direction * dt * this.fps()));
    this.time.set(time);
    if (this.#audible()) this.#audio.sync(time, true);
    const times = this.trackTimes();
    for (let r = 0; r < times.length; r++) {
      if (this.isRowRunning(r, times[r])) this.enterItemAt(r, times[r]);
      // The track ran out while others go on: its last item is left like an item before a gap.
      else if (this.playingRowItem[r] != null) this.stopPrev(r);
    }
    const ended = direction === 1 ? time >= length : time <= 0;
    if (ended) {
      if (this.loop()) this.rewindAndContinue();
      else this.stop();
      return;
    }
    this.rafHandle = requestAnimationFrame(this.tick);
  };

  /** Sets the time for a restart from one end; the poses of an earlier seek are reset. */
  private restartAt(time: number): void {
    this.resetPosedGroups();
    this.time.set(time);
    this.playingRowItem = this.#seq.timelines().map(() => null);
  }

  /** Starts, in every track that has something to play at its position, the item there. */
  private dispatchRunningRows(): void {
    const times = this.trackTimes();
    for (let r = 0; r < times.length; r++) {
      if (this.isRowRunning(r, times[r]))
        this.dispatchItemChange(r, times[r], this.spanAt(r, times[r]));
    }
  }

  /** Starts the item under `time` when it is not the one playing in that row. */
  private enterItemAt(row: number, time: number): void {
    const span = this.spanAt(row, time);
    if (!span.item) {
      if (this.playingRowItem[row] != null) this.dispatchItemChange(row, time, span);
      return;
    }
    if (
      span.item.id !== this.playingRowItem[row] ||
      this.playingRowDirection[row] !== this.direction()
    ) {
      this.dispatchItemChange(row, time, span);
    }
  }

  private rewindAndContinue(): void {
    this.resetAllGroups();
    this.restartAt(this.direction() === 1 ? 0 : this.length());
    if (this.#audible()) this.#audio.sync(this.time(), true, true);
    this.lastTimestamp = null;
    this.rafHandle = requestAnimationFrame(this.tick);
  }

  /** The item of a row under `time` in the current direction; none in a gap (see trackPosition). */
  private spanAt(row: number, time: number): ItemSpan {
    const items = (this.#seq.timelines()[row] ?? []) as (TimelineItem & Placed)[];
    const position = trackPosition(items, time, this.direction());
    if (!position) return { item: null as never, startFrame: 0, endFrame: 0 };
    const item = items[position.index];
    return { item, startFrame: position.start, endFrame: position.start + item.duration };
  }

  private dispatchItemChange(row: number, time: number, span: ItemSpan): void {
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
      const speedRatio = (this.fps() / nativeFps) * item.speed;
      // from > to plays the group backwards; the speed ratio stays positive
      const { from, to } = itemFrameRange({
        position: time - span.startFrame,
        duration: item.duration,
        first: group.from + item.trimStart,
        last: group.to - item.trimEnd,
        reverse: item.reverse,
        direction: this.direction(),
        speed: item.speed,
      });
      this.resetGroup(group);
      group.start(false, speedRatio, from, to);
      this.playingRowItem[row] = item.id;
      this.playingRowDirection[row] = this.direction();
    } else {
      this.playingRowItem[row] = item.id;
      this.playingRowDirection[row] = this.direction();
    }
  }

  /**
   * Leaves the item playing in `row`: stops its group (and resets it unless it holds its end
   * state). When another row is playing an item of the same group, the group now belongs to that
   * row: only this row's entry is cleared and the group is left running.
   */
  private stopPrev(row: number): void {
    const id = this.playingRowItem[row];
    if (id == null) return;
    const timelines = this.#seq.timelines();
    const prev = timelines[row]?.find(it => it.id === id);
    if (
      prev?.kind === 'sequence' &&
      prev.animationGroup &&
      !this.groupPlayingElsewhere(row, prev.animationGroup)
    ) {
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

  /** Whether the item playing in a row other than `row` uses `group`. */
  private groupPlayingElsewhere(row: number, group: AnimationGroup): boolean {
    const timelines = this.#seq.timelines();
    return this.playingRowItem.some((otherId, r) => {
      if (r === row || otherId == null) return false;
      const other = timelines[r]?.find(it => it.id === otherId);
      return other?.kind === 'sequence' && other.animationGroup === group;
    });
  }

  /**
   * The pose of each group a track touches at `time`, walking its items in order (later items
   * overwrite earlier ones for the same group): a finished item gives its end frame when it holds
   * it (holdEndState), else `null` (reset, as playback does when it leaves the item); the item
   * under `time` gives its frame. Items that start after `time` are not touched.
   */
  private trackPoses(row: number, time: number): Map<AnimationGroup, number | null> {
    const poses = new Map<AnimationGroup, number | null>();
    for (const item of (this.#seq.timelines()[row] ?? []) as (TimelineItem & Placed)[]) {
      if (time < item.start) break;
      const end = item.start + item.duration;
      if (item.kind === 'sequence' && item.animationGroup) {
        if (time >= end) {
          poses.set(
            item.animationGroup,
            item.holdEndState ? this.frameAt(item, item.duration) : null,
          );
        } else {
          poses.set(item.animationGroup, this.frameAt(item, time - item.start));
        }
      }
      if (time < end) break;
    }
    return poses;
  }

  /** The animation frame an item shows at `position` frames after its start. */
  private frameAt(item: Sequence, position: number): number {
    const group = item.animationGroup!;
    return itemFrameRange({
      position,
      duration: item.duration,
      first: group.from + item.trimStart,
      last: group.to - item.trimEnd,
      reverse: item.reverse,
      direction: 1,
      speed: item.speed,
    }).from;
  }

  /** Holds a group still at one frame. */
  private showFrame(group: AnimationGroup, frame: number): void {
    group.stop();
    group.start(false, 1, group.from, group.to);
    group.pause();
    group.goToFrame(frame);
    this.#posedGroups.add(group);
  }

  private resetGroup(group: AnimationGroup): void {
    group.stop();
    try {
      group.reset();
    } catch {
      // reset can throw on disposed groups; safe to ignore
    }
  }

  /** Resets every group the sequence uses, and groups an earlier seek posed (also unused ones). */
  private resetAllGroups(): void {
    const groups = new Set<AnimationGroup>(this.#posedGroups);
    this.#posedGroups.clear();
    for (const row of this.#seq.timelines()) {
      for (const item of row) {
        if (item.kind === 'sequence' && item.animationGroup) groups.add(item.animationGroup);
      }
    }
    groups.forEach(group => this.resetGroup(group));
  }

  private resetPosedGroups(): void {
    this.#posedGroups.forEach(group => this.resetGroup(group));
    this.#posedGroups.clear();
  }

  /**
   * Whether a row has an item to play at its position in the current direction: forwards until
   * its end; backwards below its end (a shorter track waits at its end) and above 0.
   */
  private isRowRunning(row: number, time: number): boolean {
    const total = this.rowTotals()[row] ?? 0;
    if (total <= 0 || time >= total) return false;
    return this.direction() === 1 || time > 0;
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
          .map(
            it =>
              `${it.id}:${'start' in it ? it.start : 0}:${it.duration}${it.kind === 'sequence' && it.reverse ? ':r' : ''}${it.kind === 'sequence' ? `:s${it.speed}:t${it.trimStart}-${it.trimEnd}` : ''}${it.kind === 'audio' ? `:a${it.trimStart}-${it.trimEnd}` : ''}`,
          )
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
