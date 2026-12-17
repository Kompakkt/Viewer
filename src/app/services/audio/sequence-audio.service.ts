import { DestroyRef, Service, effect, inject, signal, untracked } from '@angular/core';
import { AudioEngineService } from './audio-engine.service';
import { createAudioClip, type AudioClip, type AudioClipState } from './audio-clip';
import { SequenceEditorService } from '../sequence-editor.service';
import { audioActions, audioAt, audioFrames, type AudioItem } from '../playback/audio-math';

/** What an audio item's clip is doing: its clip state, or 'missing' (a local file not chosen yet). */
export type AudioItemState = AudioClipState | { status: 'missing' };

/**
 * The audio of the active Kompakkt sequence: one clip per audio item, created when the item
 * appears and disposed when it goes or the sequence changes. The playback controller tells it the
 * time (`sync`); between syncs the clips play on by themselves. Local files are kept as object
 * URLs for the session, by name.
 *
 * Invariant: a clip that keeps sounding is never restarted (every start is audible); only clips
 * that start sounding, or all clips on `force` (jump, resume, rewind, end of scrubbing), are
 * placed. A file that finishes loading with a different length counts as an edit of the item
 * and stops playback.
 */
@Service()
export class SequenceAudioService {
  #engine = inject(AudioEngineService);
  #seq = inject(SequenceEditorService);
  /** clip per item id, with the URL it was made from */
  #clips = new Map<string, { clip: AudioClip; url: string; unsubscribe: () => void }>();
  #files = new Map<string, string>();
  #rate = 1;
  /** ids that sounded at the last sync, and whether playing */
  #lastKey = '';
  /** ids of the clips started (and not silenced since) by `sync` */
  #sounding = new Set<string>();

  readonly states = signal<ReadonlyMap<string, AudioItemState>>(new Map());
  /** bumps when a local file is provided, so items waiting for it get their clip */
  readonly #filesVersion = signal(0);

  constructor() {
    effect(() => {
      this.#filesVersion();
      const items = this.#audioItems();
      untracked(() => this.#reconcile(items));
    });
    inject(DestroyRef).onDestroy(() => {
      this.#clips.forEach(entry => {
        entry.unsubscribe();
        entry.clip.dispose();
      });
      this.#clips.clear();
      this.#files.forEach(url => URL.revokeObjectURL(url));
    });
  }

  /** the audio items of the active sequence */
  #audioItems(): AudioItem[] {
    return this.#seq
      .timelines()
      .flat()
      .filter((item): item is AudioItem => item.kind === 'audio');
  }

  #urlOf(item: AudioItem): string | undefined {
    return item.source.kind === 'url' ? item.source.url : this.#files.get(item.source.name);
  }

  #reconcile(items: AudioItem[]) {
    const states = new Map<string, AudioItemState>();
    const keep = new Set<string>();
    // whether a clip was created or disposed; only then must the next sync place the clips again
    let changed = false;
    for (const item of items) {
      const url = this.#urlOf(item);
      if (!url) {
        states.set(item.id, { status: 'missing' });
        continue;
      }
      let entry = this.#clips.get(item.id);
      if (entry && entry.url !== url) {
        entry.unsubscribe();
        entry.clip.dispose();
        entry = undefined;
        this.#clips.delete(item.id);
        this.#sounding.delete(item.id);
        changed = true;
      }
      if (!entry) {
        const clip = createAudioClip({ url, name: item.name }, this.#engine.get(), {
          volume: item.volume,
        });
        clip.setPlaybackRate(this.#rate);
        const unsubscribe = clip.onStateChange(state => {
          this.states.update(map => new Map(map).set(item.id, state));
          const length = clip.length();
          if (state.status === 'ready' && length)
            this.#seq.setAudioLength(item.id, audioFrames(length));
        });
        entry = { clip, url, unsubscribe };
        this.#clips.set(item.id, entry);
        changed = true;
      }
      entry.clip.setVolume(item.volume);
      keep.add(item.id);
      states.set(item.id, entry.clip.state());
    }
    for (const [id, entry] of this.#clips) {
      if (keep.has(id)) continue;
      entry.unsubscribe();
      entry.clip.dispose();
      this.#clips.delete(id);
      this.#sounding.delete(id);
      changed = true;
    }
    this.states.set(states);
    if (changed) this.#lastKey = '';
  }

  /**
   * Puts the audio at timeline frame `time`: while `playing` (forwards), each item under the time
   * plays from its place in the file and the rest is silent; otherwise all is silent. Cheap when
   * nothing changed since the last call (the same items sounding, still playing), so it may be
   * called on every frame; `force` re-places all clips (after a jump). A clip that keeps sounding
   * is not touched, as every start is audible.
   */
  sync(time: number, playing: boolean, force = false): void {
    if (this.#clips.size === 0) return;
    const cues = playing ? audioAt(this.#audioItems(), time) : [];
    const key = `${playing}:${cues.map(cue => cue.id).join(',')}`;
    if (!force && key === this.#lastKey) return;
    this.#lastKey = key;
    const { play, silence } = audioActions(this.#sounding, cues, [...this.#clips.keys()], force);
    for (const cue of play) {
      const entry = this.#clips.get(cue.id);
      if (!entry) continue;
      entry.clip.seek(cue.offset, true);
      this.#sounding.add(cue.id);
    }
    for (const id of silence) {
      this.#clips.get(id)?.clip.seek(0, false);
      this.#sounding.delete(id);
    }
  }

  /** Silences all audio (pause, stop, playing backwards). */
  silence(): void {
    this.sync(0, false, true);
  }

  /** Playback rate of all clips: the sequence's FPS over AUDIO_FPS. */
  setRate(rate: number): void {
    this.#rate = rate;
    this.#clips.forEach(entry => entry.clip.setPlaybackRate(rate));
  }

  /** A local file chosen by the user; every audio item with this file name uses it. */
  provideFile(file: File): void {
    const old = this.#files.get(file.name);
    if (old) URL.revokeObjectURL(old);
    this.#files.set(file.name, URL.createObjectURL(file));
    this.#filesVersion.update(v => v + 1);
  }

  hasFile(name: string): boolean {
    return this.#files.has(name);
  }
}
