import { IAudioContainer } from '../container.interfaces';

export const beforeAudioRender = (audioContainer: IAudioContainer) => {
  const { clip, spectrogram } = audioContainer;
  const analyzer = clip.analyzer();
  if (!analyzer || !clip.isPlaying()) return;
  spectrogram.update(analyzer);
};
