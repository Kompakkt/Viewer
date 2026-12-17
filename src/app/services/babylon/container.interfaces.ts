import {
  Mesh,
  AnimationGroup,
  IParticleSystem,
  Skeleton,
  StandardMaterial,
  Texture,
} from '@babylonjs/core';
import type { AudioClip } from '../audio/audio-clip';
import { AudioSpectrogram } from './audio-spectrogram';

export interface IAudioContainer {
  clip: AudioClip;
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
