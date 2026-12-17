import { Component, computed, inject, signal } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { ButtonComponent, ButtonRowComponent, InputComponent } from '@kompakkt/komponents';
import { FluentPipe } from 'src/app/pipes/fluent.pipe';
import { pickAudioFile } from 'src/app/services/audio/pick-audio-file';
import { SequenceAudioService } from 'src/app/services/audio/sequence-audio.service';
import type { AudioSource } from 'src/app/services/sequence-editor.service';

/** Asks for the audio of a new audio item: a link, or a local file. */
@Component({
  selector: 'app-add-audio-dialog',
  imports: [FluentPipe, InputComponent, ButtonComponent, ButtonRowComponent],
  templateUrl: './add-audio-dialog.component.html',
  styleUrl: './add-audio-dialog.component.scss',
})
export class AddAudioDialogComponent {
  #ref = inject(MatDialogRef<AddAudioDialogComponent, AudioSource | undefined>);
  #audio = inject(SequenceAudioService);
  url = signal('');
  validUrl = computed(() => {
    try {
      const url = new URL(this.url().trim());
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  });

  addUrl() {
    if (!this.validUrl()) return;
    this.#ref.close({ kind: 'url', url: this.url().trim() });
  }

  /** A chosen file is handed to the audio service; the dialog closes with the name it is kept under. */
  async chooseFile() {
    const file = await pickAudioFile();
    if (!file) return;
    const name = this.#audio.addFile(file);
    this.#ref.close({ kind: 'file', name });
  }

  cancel() {
    this.#ref.close(undefined);
  }
}
