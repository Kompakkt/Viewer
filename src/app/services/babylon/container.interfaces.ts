import {
  Mesh,
  AnimationGroup,
  IParticleSystem,
  Skeleton,
  StandardMaterial,
  Texture,
  Sound,
} from '@babylonjs/core';
import { AudioSpectrogram } from './audio-spectrogram';

export interface IAudioContainer {
  audio: Sound;
  analyzer?: AnalyserNode;
  analyzerSink?: GainNode;
  spectrogram: AudioSpectrogram;
}

export interface IVideoContainer {
  video: HTMLVideoElement;
  plane: Mesh;
}

export interface IImageContainer {
  image: Texture;
  plane: Mesh;
  material?: StandardMaterial;
}

export interface I3DEntityContainer {
  meshes: Mesh[];
  particleSystems: IParticleSystem[];
  skeletons: Skeleton[];
  animationGroups: AnimationGroup[];
}
