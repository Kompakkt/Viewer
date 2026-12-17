import type { AudioClip, AudioClipState } from './audio-clip';
import {
  audioActions,
  audioAt,
  audioFrames,
  uniqueFileName,
  type AudioItem,
} from '../playback/audio-math';

/** What an audio item's clip is doing: its clip state, or 'missing' (a local file not chosen yet). */
export type AudioItemState = AudioClipState | { status: 'missing' };

/** What the sequence audio needs from the outside; the Angular service passes the real ones. */
export interface SequenceAudioDeps {
  /** makes the clip of an item (see createAudioClip) */
  createClip: (source: { url: string; name: string }, volume: number) => AudioClip;
  /** the file of item `id` has loaded and is `frames` long */
  setAudioLength: (id: string, frames: number) => void;
  /** the states of all audio items changed */
  onStates: (states: ReadonlyMap<string, AudioItemState>) => void;
  createObjectURL: (file: File) => string;
  revokeObjectURL: (url: string) => void;
}

/** A local file chosen in this session, under the name the items use. */
type LocalFile = { file: File; url: string };

/** Whether two chosen files are the same file (the browser gives no path to compare). */
const sameFile = (a: File, b: File) =>
  a.size === b.size && a.lastModified === b.lastModified && a.type === b.type;

/**
 * The audio of a Kompakkt sequence, without Angular: one clip per audio item, created when the
 * item appears and disposed when it goes. `sync` puts the audio at a time; between syncs the clips
 * play on by themselves. Local files are kept as object URLs for the session, by name.
 *
 * Invariant: a clip that keeps sounding is never restarted (every start is audible); only clips
 * that start sounding, or all clips on `force` (jump, resume, rewind, end of scrubbing), are
 * placed. A file that finishes loading with a different length counts as an edit of the item
 * and stops playback.
 */
export class SequenceAudio {
  /** clip per item id, with the URL it was made from */
  #clips = new Map<string, { clip: AudioClip; url: string; unsubscribe: () => void }>();
  #files = new Map<string, LocalFile>();
  #states = new Map<string, AudioItemState>();
  #rate = 1;
  /** ids that sounded at the last sync, and whether playing */
  #lastKey = '';
  /** ids of the clips started (and not silenced since) by `sync` */
  #sounding = new Set<string>();

  constructor(private readonly deps: SequenceAudioDeps) {}

  #urlOf(item: AudioItem): string | undefined {
    return item.source.kind === 'url' ? item.source.url : this.#files.get(item.source.name)?.url;
  }

  #setStates(states: Map<string, AudioItemState>) {
    this.#states = states;
    this.deps.onStates(states);
  }

  #drop(id: string) {
    const entry = this.#clips.get(id);
    if (!entry) return;
    entry.unsubscribe();
    entry.clip.dispose();
    this.#clips.delete(id);
    this.#sounding.delete(id);
  }

  /** Makes, keeps or disposes clips so there is one per item of `items` that has a file. */
  reconcile(items: AudioItem[]): void {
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
        this.#drop(item.id);
        entry = undefined;
        changed = true;
      }
      if (!entry) {
        const clip = this.deps.createClip({ url, name: item.name }, item.volume);
        clip.setPlaybackRate(this.#rate);
        const unsubscribe = clip.onStateChange(state => {
          this.#setStates(new Map(this.#states).set(item.id, state));
          const length = clip.length();
          if (state.status === 'ready' && length)
            this.deps.setAudioLength(item.id, audioFrames(length));
        });
        entry = { clip, url, unsubscribe };
        this.#clips.set(item.id, entry);
        changed = true;
      }
      entry.clip.setVolume(item.volume);
      keep.add(item.id);
      states.set(item.id, entry.clip.state());
    }
    for (const id of [...this.#clips.keys()]) {
      if (keep.has(id)) continue;
      this.#drop(id);
      changed = true;
    }
    this.#setStates(states);
    if (changed) this.#lastKey = '';
  }

  /**
   * Puts the audio of `items` at timeline frame `time`: while `playing` (forwards), each item under
   * the time plays from its place in the file and the rest is silent; otherwise all is silent.
   * Cheap when nothing changed since the last call (the same items sounding, still playing), so it
   * may be called on every frame; `force` re-places all clips (after a jump). A clip that keeps
   * sounding is not touched, as every start is audible.
   */
  sync(items: AudioItem[], time: number, playing: boolean, force = false): void {
    if (this.#clips.size === 0) return;
    const cues = playing ? audioAt(items, time).filter(cue => this.#clips.has(cue.id)) : [];
    const key = `${playing}:${cues.map(cue => cue.id).join(',')}`;
    if (!force && key === this.#lastKey) return;
    this.#lastKey = key;
    const { play, silence } = audioActions(this.#sounding, cues, [...this.#clips.keys()], force);
    for (const cue of play) {
      this.#clips.get(cue.id)?.clip.seek(cue.offset, true);
      this.#sounding.add(cue.id);
    }
    for (const id of silence) {
      this.#clips.get(id)?.clip.seek(0, false);
      this.#sounding.delete(id);
    }
  }

  /** Silences all audio (pause, stop, playing backwards, hidden tab). */
  silence(): void {
    this.sync([], 0, false, true);
  }

  /** Playback rate of all clips: the sequence's FPS over AUDIO_FPS. */
  setRate(rate: number): void {
    this.#rate = rate;
    this.#clips.forEach(entry => entry.clip.setPlaybackRate(rate));
  }

  /**
   * A local file chosen for a new item. Returns the name the item should use: the file's own name,
   * or a free variant of it ("click (2).wav") when a different file of that name was chosen before,
   * so the items of the earlier file keep their audio. The same file again keeps its name.
   */
  addFile(file: File): string {
    const existing = this.#files.get(file.name);
    if (existing && sameFile(existing.file, file)) return file.name;
    const name = existing ? uniqueFileName(file.name, n => this.#files.has(n)) : file.name;
    this.#files.set(name, { file, url: this.deps.createObjectURL(file) });
    return name;
  }

  /** The file for items that use `name` (a file missing after an import); replaces any before. */
  setFile(name: string, file: File): void {
    const old = this.#files.get(name);
    if (old) this.deps.revokeObjectURL(old.url);
    this.#files.set(name, { file, url: this.deps.createObjectURL(file) });
  }

  /** Disposes all clips and revokes the local files' URLs. */
  dispose(): void {
    [...this.#clips.keys()].forEach(id => this.#drop(id));
    this.#files.forEach(entry => this.deps.revokeObjectURL(entry.url));
    this.#files.clear();
  }
}
