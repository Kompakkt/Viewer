import { DestroyRef, Service, effect, inject, signal, untracked } from '@angular/core';
import { AudioEngineService } from './audio-engine.service';
import { createAudioClip } from './audio-clip';
import { SequenceAudio, type AudioItemState } from './sequence-audio';
import { SequenceEditorService } from '../sequence-editor.service';
import type { AudioItem } from '../playback/audio-math';

export type { AudioItemState } from './sequence-audio';

/**
 * The audio of the active Kompakkt sequence (see SequenceAudio): keeps its clips in step with the
 * sequence's audio items. The playback controller tells it the time (`sync`).
 */
@Service()
export class SequenceAudioService {
  #engine = inject(AudioEngineService);
  #seq = inject(SequenceEditorService);

  readonly states = signal<ReadonlyMap<string, AudioItemState>>(new Map());
  /** bumps when a local file is provided, so items waiting for it get their clip */
  readonly #filesVersion = signal(0);

  #audio = new SequenceAudio({
    createClip: (source, volume) => createAudioClip(source, this.#engine.get(), { volume }),
    setAudioLength: (id, frames) => this.#seq.setAudioLength(id, frames),
    onStates: states => this.states.set(states),
    createObjectURL: file => URL.createObjectURL(file),
    revokeObjectURL: url => URL.revokeObjectURL(url),
  });

  constructor() {
    effect(() => {
      this.#filesVersion();
      const items = this.#audioItems();
      untracked(() => this.#audio.reconcile(items));
    });
    inject(DestroyRef).onDestroy(() => this.#audio.dispose());
  }

  /** the audio items of the active sequence */
  #audioItems(): AudioItem[] {
    return this.#seq
      .timelines()
      .flat()
      .filter((item): item is AudioItem => item.kind === 'audio');
  }

  /** Puts the audio at timeline frame `time` (see SequenceAudio.sync). */
  sync(time: number, playing: boolean, force = false): void {
    this.#audio.sync(this.#audioItems(), time, playing, force);
  }

  /** Silences all audio (pause, stop, playing backwards, hidden tab). */
  silence(): void {
    this.#audio.silence();
  }

  /** Playback rate of all clips: the sequence's FPS over AUDIO_FPS. */
  setRate(rate: number): void {
    this.#audio.setRate(rate);
  }

  /** A local file chosen for a new item; returns the name the item should use. */
  addFile(file: File): string {
    const name = this.#audio.addFile(file);
    this.#filesVersion.update(v => v + 1);
    return name;
  }

  /** The file for the items that use `name` (a file missing after an import). */
  setFile(name: string, file: File): void {
    this.#audio.setFile(name, file);
    this.#filesVersion.update(v => v + 1);
  }
}
