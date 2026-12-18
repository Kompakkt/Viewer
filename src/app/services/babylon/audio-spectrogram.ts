import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial,
  Tags,
} from '@babylonjs/core';
import type { AudioClipAnalyzer } from '../audio/audio-clip';

/* oxlint-disable unicorn/prefer-at */

export const AUDIO_PLANE_WIDTH = 16;
export const AUDIO_PLANE_HEIGHT = 9;
export const AUDIO_PLANE_NAME = 'audioSpectrogramPlane';

const TEXTURE_WIDTH = 512;
const TEXTURE_HEIGHT = 256;
const COLUMN_WIDTH = 3;
const BAND_COUNT = TEXTURE_HEIGHT;
const MIN_FREQUENCY = 30;
const MAX_FREQUENCY = 16000;
const UPDATE_INTERVAL_MS = 1000 / 30;

const PALETTE_STOPS: [number, number, number][] = [
  [4, 4, 12],
  [40, 12, 74],
  [96, 20, 110],
  [166, 42, 96],
  [222, 92, 48],
  [250, 168, 36],
  [252, 238, 160],
];

const createPalette = () => {
  const palette = new Uint8Array(256 * 3);
  const segments = PALETTE_STOPS.length - 1;
  for (let index = 0; index < 256; index++) {
    const position = (index / 255) * segments;
    const segment = Math.min(Math.floor(position), segments - 1);
    const progress = position - segment;
    const from = PALETTE_STOPS[segment];
    const to = PALETTE_STOPS[segment + 1];
    palette[index * 3] = from[0] + (to[0] - from[0]) * progress;
    palette[index * 3 + 1] = from[1] + (to[1] - from[1]) * progress;
    palette[index * 3 + 2] = from[2] + (to[2] - from[2]) * progress;
  }
  return palette;
};

const createCanvas = () => {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_WIDTH;
  canvas.height = TEXTURE_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create 2d context for audio spectrogram');
  return { canvas, context };
};

export class AudioSpectrogram {
  readonly plane: Mesh;

  readonly #texture: DynamicTexture;
  readonly #material: StandardMaterial;
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #scratch: HTMLCanvasElement;
  readonly #scratchContext: CanvasRenderingContext2D;
  readonly #palette = createPalette();
  readonly #bandEdges = new Uint32Array(BAND_COUNT + 1);

  #column: ImageData | undefined;
  #frequencyData: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  #binCount = 0;
  #nyquist = 0;
  #lastUpdate = 0;

  constructor(scene: Scene) {
    const { canvas, context } = createCanvas();
    const scratch = createCanvas();
    this.#canvas = canvas;
    this.#context = context;
    this.#scratch = scratch.canvas;
    this.#scratchContext = scratch.context;

    this.#texture = new DynamicTexture('audioSpectrogramTexture', canvas, scene, false);
    this.#texture.hasAlpha = false;

    this.#material = new StandardMaterial('audioSpectrogramMaterial', scene);
    this.#material.diffuseTexture = this.#texture;
    this.#material.emissiveColor = new Color3(1, 1, 1);
    this.#material.disableLighting = true;

    this.plane = MeshBuilder.CreatePlane(
      AUDIO_PLANE_NAME,
      { width: AUDIO_PLANE_WIDTH, height: AUDIO_PLANE_HEIGHT },
      scene,
    );
    this.plane.material = this.#material;
    this.plane.renderingGroupId = 3;
    Tags.AddTagsTo(this.plane, 'mediaGround');
    Tags.AddTagsTo(this.plane, 'audioSpectrogram');

    this.#context.fillStyle = '#000';
    this.#context.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
    this.#texture.update();
  }

  update(analyzer: AudioClipAnalyzer) {
    const now = performance.now();
    if (now - this.#lastUpdate < UPDATE_INTERVAL_MS) return;
    this.#lastUpdate = now;

    this.#prepareBands(analyzer);
    analyzer.getByteFrequencyData(this.#frequencyData);
    this.#scroll();
    this.#drawColumn();
    this.#texture.update();
  }

  dispose() {
    this.#texture.dispose();
    this.#material.dispose();
    this.plane.dispose();
  }

  #prepareBands(analyzer: AudioClipAnalyzer) {
    const nyquist = analyzer.sampleRate / 2;
    if (this.#binCount === analyzer.frequencyBinCount && this.#nyquist === nyquist) return;

    this.#binCount = analyzer.frequencyBinCount;
    this.#nyquist = nyquist;
    this.#frequencyData = new Uint8Array(this.#binCount);
    this.#column = this.#context.createImageData(COLUMN_WIDTH, TEXTURE_HEIGHT);

    const maxFrequency = Math.min(MAX_FREQUENCY, nyquist);
    for (let band = 0; band <= BAND_COUNT; band++) {
      const frequency = MIN_FREQUENCY * Math.pow(maxFrequency / MIN_FREQUENCY, band / BAND_COUNT);
      const bin = Math.floor((frequency / nyquist) * this.#binCount);
      this.#bandEdges[band] = Math.min(bin, this.#binCount - 1);
    }
  }

  #scroll() {
    this.#scratchContext.clearRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
    this.#scratchContext.drawImage(this.#canvas, 0, 0);
    this.#context.clearRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
    this.#context.drawImage(this.#scratch, -COLUMN_WIDTH, 0);
  }

  #drawColumn() {
    const column = this.#column;
    if (!column) return;

    const { data } = column;
    for (let band = 0; band < BAND_COUNT; band++) {
      const start = this.#bandEdges[band];
      const end = Math.max(this.#bandEdges[band + 1], start + 1);
      let value = 0;
      for (let bin = start; bin < end; bin++) {
        value = Math.max(value, this.#frequencyData[bin]);
      }

      const color = value * 3;
      for (let pixel = 0; pixel < COLUMN_WIDTH; pixel++) {
        const offset = ((TEXTURE_HEIGHT - 1 - band) * COLUMN_WIDTH + pixel) * 4;
        data[offset] = this.#palette[color];
        data[offset + 1] = this.#palette[color + 1];
        data[offset + 2] = this.#palette[color + 2];
        data[offset + 3] = 255;
      }
    }

    this.#context.putImageData(column, TEXTURE_WIDTH - COLUMN_WIDTH, 0);
  }
}
