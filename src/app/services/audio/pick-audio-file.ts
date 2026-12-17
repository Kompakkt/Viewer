/**
 * Opens the browser's file picker for one audio file. Resolves with the chosen file, or undefined
 * when the picker is cancelled. The input is kept in the document while the picker is open, so
 * it is not garbage-collected (and its change event lost) before the user chooses.
 */
export function pickAudioFile(): Promise<File | undefined> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*';
    input.hidden = true;
    const done = (file: File | undefined) => {
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => done([...(input.files ?? [])].at(0)), { once: true });
    input.addEventListener('cancel', () => done(undefined), { once: true });
    document.body.append(input);
    input.click();
  });
}
