import { IAudioContainer } from '../container.interfaces';

export const beforeAudioRender = (audioContainer: IAudioContainer) => {
  const { analyzer, audio, spectrogram } = audioContainer;
  if (!analyzer || !audio.isPlaying) return;
  spectrogram.update(analyzer);
};
