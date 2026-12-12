import { Service, inject, signal } from '@angular/core';
import { BabylonService } from '../services/babylon/babylon.service';
import type { TimelinePlayback } from './timeline';

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every(id => b.has(id));

/**
 * Plays the timeline of an imported IIIF Scene with a duration (see timeline.ts) in real time.
 * The player bar shows it. Loading another scene ends it.
 */
@Service()
export class TimelinePlayerService {
  #playback?: TimelinePlayback;
  #frame?: number;
  #last?: number;

  /** seconds; undefined: the scene has no timeline */
  readonly duration = signal<number | undefined>(undefined);
  readonly time = signal(0);
  readonly playing = signal(false);
  /** comments outside their interval (hidden in the scene) */
  readonly hiddenComments = signal<ReadonlySet<string>>(new Set(), { equal: sameSet });

  constructor() {
    inject(BabylonService).onClearSceneObservable.add(() => this.detach());
  }

  /** Takes over the timeline of a newly built scene, at its start and paused. */
  attach(playback: TimelinePlayback) {
    this.detach();
    this.#playback = playback;
    this.duration.set(playback.duration);
    this.seek(0);
  }

  detach() {
    this.#stopFrames();
    this.#playback = undefined;
    this.duration.set(undefined);
    this.time.set(0);
    this.playing.set(false);
    this.hiddenComments.set(new Set());
  }

  /**
   * Swaps in a rebuilt timeline (edited timing), at the same time and still playing if it was;
   * undefined: the scene has no timeline any more.
   */
  replace(playback: TimelinePlayback | undefined) {
    const time = this.time();
    const wasPlaying = this.playing();
    if (!playback) {
      this.detach();
      return;
    }
    // The old playback is dropped without pausing it: pausing would apply its animations again,
    // which rebuildTimeline has just reset. The new playback's seek sets everything.
    this.#stopFrames();
    this.playing.set(false);
    this.#playback = playback;
    this.duration.set(playback.duration);
    const next = Math.min(time, playback.duration);
    this.seek(next);
    if (wasPlaying && next < playback.duration) this.play();
  }

  play() {
    const playback = this.#playback;
    if (!playback || this.playing()) return;
    if (playback.time() >= playback.duration) playback.seek(0);
    playback.setRunning(true);
    this.playing.set(true);
    this.#last = undefined;
    this.#frame = requestAnimationFrame(this.#tick);
    this.#sync();
  }

  pause() {
    if (!this.#playback || !this.playing()) return;
    this.#stopFrames();
    this.#playback.setRunning(false);
    this.playing.set(false);
    this.#sync();
  }

  /** Pauses and returns to the start. */
  stop() {
    this.pause();
    this.seek(0);
  }

  seek(time: number) {
    this.#playback?.seek(time);
    this.#sync();
  }

  /** A selected comment with a time moves the playhead there. */
  seekToComment(commentAnnotationId: string) {
    const time = this.#playback?.commentTimes.get(commentAnnotationId);
    if (time !== undefined) this.seek(time);
  }

  #tick = (now: number) => {
    const playback = this.#playback;
    if (!playback || !this.playing()) return;
    if (this.#last !== undefined) playback.advance(playback.time() + (now - this.#last) / 1000);
    this.#last = now;
    this.#sync();
    if (playback.time() >= playback.duration) {
      this.pause();
      return;
    }
    this.#frame = requestAnimationFrame(this.#tick);
  };

  #stopFrames() {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#frame = undefined;
    this.#last = undefined;
  }

  #sync() {
    const playback = this.#playback;
    if (!playback) return;
    this.time.set(playback.time());
    this.hiddenComments.set(playback.hiddenComments());
  }
}
