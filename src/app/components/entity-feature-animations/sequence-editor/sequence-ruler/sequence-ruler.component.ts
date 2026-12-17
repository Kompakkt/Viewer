import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { minorStep, pxToUnits, rulerStep } from 'src/app/services/playback/playback-math';

/** labelled ticks are at least this far apart */
const MIN_LABEL_PX = 60;

type Tick = { at: number; percent: number; major: boolean; label: string; sub: string | null };

/**
 * Ruler above the tracks: ticks with labels and the playhead's handle. Clicking or dragging on it
 * emits `seek` with the units under the pointer; arrow keys, Home and End move the playhead too.
 * The host's CSS width must show exactly `end` units.
 */
@Component({
  selector: 'app-sequence-ruler',
  templateUrl: './sequence-ruler.component.html',
  styleUrl: './sequence-ruler.component.scss',
  host: {
    'role': 'slider',
    'tabindex': '0',
    '[attr.aria-label]': 'label()',
    '[attr.aria-valuemin]': '0',
    '[attr.aria-valuemax]': 'end()',
    '[attr.aria-valuenow]': 'time()',
    '(pointerdown)': 'onPointerDown($event)',
    '(pointermove)': 'onPointerMove($event)',
    '(pointerup)': 'onPointerUp($event)',
    '(pointercancel)': 'onPointerUp($event)',
    '(lostpointercapture)': 'onPointerUp($event)',
    '(keydown)': 'onKeyDown($event)',
  },
})
export class SequenceRulerComponent {
  /** frames or seconds the ruler spans */
  readonly end = input.required<number>();
  /** position of the playhead, in the same unit */
  readonly time = input.required<number>();
  readonly unit = input<'frames' | 'seconds'>('frames');
  /** frames per second: the seconds under the frame labels */
  readonly fps = input(60);
  readonly label = input('');
  readonly seek = output<number>();
  /** true when a drag (or click) on the ruler starts, false when it ends */
  readonly scrub = output<boolean>();

  #host = inject<ElementRef<HTMLElement>>(ElementRef);
  #widthPx = signal(0);
  #dragging = false;

  constructor() {
    effect(onCleanup => {
      const observer = new ResizeObserver(([entry]) => this.#widthPx.set(entry.contentRect.width));
      observer.observe(this.#host.nativeElement);
      onCleanup(() => observer.disconnect());
    });
  }

  /** smallest step: a frame, or a tenth of a second */
  readonly #minStep = computed(() => (this.unit() === 'frames' ? 1 : 0.1));

  readonly ticks = computed<Tick[]>(() => {
    const end = this.end();
    if (!(end > 0)) return [];
    const step = rulerStep(end, this.#widthPx(), MIN_LABEL_PX, this.#minStep());
    const minor = minorStep(step, this.#minStep()) ?? step;
    const perStep = Math.round(step / minor);
    const count = Math.floor(end / minor + 1e-9);
    const ticks: Tick[] = [];
    for (let i = 0; i <= count; i++) {
      const at = Math.round(i * minor * 1e6) / 1e6;
      const major = i % perStep === 0;
      ticks.push({
        at,
        percent: (at / end) * 100,
        major,
        label: major ? this.#format(at) : '',
        sub: major && this.unit() === 'frames' ? `${(at / this.fps()).toFixed(1)} s` : null,
      });
    }
    return ticks;
  });

  readonly handlePercent = computed(() => {
    const end = this.end();
    return end > 0 ? (Math.max(0, Math.min(end, this.time())) / end) * 100 : 0;
  });

  onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.#dragging = true;
    this.scrub.emit(true);
    this.#host.nativeElement.focus({ preventScroll: true });
    this.#host.nativeElement.setPointerCapture(event.pointerId);
    this.#emitAt(event.clientX);
    event.preventDefault();
  }

  onPointerMove(event: PointerEvent): void {
    if (this.#dragging) this.#emitAt(event.clientX);
  }

  onPointerUp(event: PointerEvent): void {
    if (!this.#dragging) return;
    this.#dragging = false;
    this.scrub.emit(false);
    const host = this.#host.nativeElement;
    if (host.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
  }

  onKeyDown(event: KeyboardEvent): void {
    const small = this.#minStep();
    const keys: Record<string, number> = {
      ArrowLeft: this.time() - small,
      ArrowRight: this.time() + small,
      PageDown: this.time() - small * 10,
      PageUp: this.time() + small * 10,
      Home: 0,
      End: this.end(),
    };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const value = keys[event.key];
    const stepped = event.key === 'Home' || event.key === 'End' ? value : this.#snap(value, small);
    this.seek.emit(this.#clamp(stepped));
  }

  #emitAt(clientX: number): void {
    const rect = this.#host.nativeElement.getBoundingClientRect();
    this.seek.emit(this.#clamp(pxToUnits(clientX - rect.left, rect.width, this.end())));
  }

  /** Snaps to the minimal step and drops floating-point noise (0.30000000000000004). */
  #snap(value: number, step: number): number {
    return Math.round(Math.round(value / step) * step * 1e6) / 1e6;
  }

  #clamp(units: number): number {
    return Math.max(0, Math.min(this.end(), units));
  }

  #format(at: number): string {
    return this.unit() === 'frames' ? String(at) : `${Number(at.toFixed(1))} s`;
  }
}
