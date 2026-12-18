import {
  Component,
  computed,
  effect,
  inject,
  Pipe,
  PipeTransform,
  signal,
  OnDestroy,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { ButtonComponent, SliderComponent } from '@kompakkt/komponents';
import { fromEvent, Subscription } from 'rxjs';
import type { AudioClip } from 'src/app/services/audio/audio-clip';
import { BabylonService } from 'src/app/services/babylon/babylon.service';

@Pipe({ name: 'prettyTime' })
class PrettyTimePipe implements PipeTransform {
  transform(inputSeconds: number): string {
    const hours = Math.floor(inputSeconds / 3600);
    const minutes = Math.floor((inputSeconds % 3600) / 60);
    const seconds = Math.floor(inputSeconds % 60);
    const milliseconds = Math.floor((inputSeconds % 1) * 100);

    const parts = [];
    if (hours > 0) {
      parts.push(hours.toString().padStart(2, '0'));
    }
    parts.push(minutes.toString().padStart(2, '0'));
    parts.push(seconds.toString().padStart(2, '0'));

    return parts.join(':') + '.' + milliseconds.toString().padStart(2, '0');
  }
}

@Component({
  selector: 'app-media-player-menu',
  imports: [MatIconModule, ButtonComponent, SliderComponent, PrettyTimePipe],
  templateUrl: './media-player-menu.component.html',
  styleUrl: './media-player-menu.component.scss',
})
export class MediaPlayerMenuComponent implements OnDestroy {
  #babylon = inject(BabylonService);

  ngOnDestroy() {
    this.#mediaElSubscriptions.forEach(sub => sub.unsubscribe());
    this.#mediaElSubscriptions = [];
  }

  mediaElement = computed<HTMLVideoElement | AudioClip | undefined>(
    () => this.#babylon.containers.video()?.video ?? this.#babylon.containers.audio()?.clip,
  );
  #isClip = (el: unknown): el is AudioClip => !!el && !(el instanceof HTMLMediaElement);
  #clipVolume = 1;
  #mediaElSubscriptions: Subscription[] = [];
  _mediaElChangedRef = effect(() => {
    const el = this.mediaElement();
    this.#mediaElSubscriptions.forEach(sub => sub.unsubscribe());
    this.#mediaElSubscriptions = [];
    this.currentTime.set(0);
    if (this.#isClip(el)) {
      // the clip has no change events: its state is read on every animation frame
      let frame = 0;
      const sync = () => {
        this.#syncClip(el);
        frame = requestAnimationFrame(sync);
      };
      sync();
      this.currentVolumePercentage.set(100);
      this.#mediaElSubscriptions.push(new Subscription(() => cancelAnimationFrame(frame)));
    } else if (el) {
      this.#mediaElSubscriptions.push(
        fromEvent(el, 'play').subscribe(() => this.isPlaying.set(true)),
        fromEvent(el, 'pause').subscribe(() => this.isPlaying.set(false)),
        fromEvent(el, 'timeupdate').subscribe(() => this.#syncVideo()),
        fromEvent(el, 'volumechange').subscribe(() =>
          this.currentVolumePercentage.set(this.#currentVolumePercentageGetter()),
        ),
      );
      this.isPlaying.set(!el.paused);
      this.currentTime.set(this.#position(el.currentTime));
      this.currentVolumePercentage.set(el.volume * 100);
    }
    console.log('[MediaPlayerMenuComponent] Media element changed:', el);
  });
  totalDuration = computed(() => {
    const el = this.mediaElement();
    if (!el) return 0;
    if (this.#isClip(el)) return el.length() ?? 0;
    return el.duration;
  });
  isPlaying = signal(false);
  currentTime = signal(0);
  currentVolumePercentage = signal(0);
  playPercentage = signal(0);

  #syncClip(clip: AudioClip) {
    this.isPlaying.set(clip.isPlaying());
    this.currentTime.set(clip.position());
    this.playPercentage.set(this.#playPercentage());
  }

  #syncVideo() {
    const el = this.mediaElement();
    if (!el || this.#isClip(el)) return;
    this.currentTime.set(this.#position(el.currentTime));
    this.playPercentage.set(this.#playPercentage());
  }

  // Looping Babylon sounds keep counting past their duration, unlike media elements
  #position(value: number) {
    const duration = this.totalDuration();
    if (duration <= 0) return 0;
    return value % duration;
  }

  #playPercentage() {
    const el = this.mediaElement();
    if (!el) return 0;
    const duration = this.totalDuration();
    if (duration <= 0) return 0;
    const position = this.#isClip(el) ? el.position() : this.#position(el.currentTime);
    return (position / duration) * 100;
  }

  #currentVolumePercentageGetter() {
    const el = this.mediaElement();
    if (!el) return 0;
    if (this.#isClip(el)) return this.#clipVolume * 100;
    return el.volume * 100;
  }

  togglePlay() {
    const el = this.mediaElement();
    if (!el) return;
    if (this.#isClip(el)) {
      if (this.isPlaying()) el.pause();
      else el.play();
      return;
    }
    void (this.isPlaying() ? el.pause() : el.play());
  }

  setVolume(percentage: number) {
    const el = this.mediaElement();
    if (!el) return;
    const volume = percentage / 100;
    if (this.#isClip(el)) {
      this.#clipVolume = volume;
      el.setVolume(volume);
    } else {
      el.volume = volume;
    }
    this.currentVolumePercentage.set(percentage);
  }

  mouseTime = signal(0);
  onPlaytimeMouseMove(event: MouseEvent) {
    const ratio = event.layerX / (event.target as HTMLElement).clientWidth;
    const newTime = ratio * this.totalDuration();
    this.mouseTime.set(newTime);
  }

  onPlaytimeClick(event: MouseEvent) {
    const ratio = event.layerX / (event.target as HTMLElement).clientWidth;
    const newTime = ratio * this.totalDuration();
    const el = this.mediaElement();
    if (!el) return;
    if (this.#isClip(el)) {
      el.seek(newTime, el.isPlaying());
    } else {
      el.currentTime = newTime;
    }
    this.currentTime.set(this.#position(newTime));
    this.playPercentage.set(this.#playPercentage());
  }

  #mouseTracker = signal<number>(0);
  isMouseInVolume = computed(() => this.#mouseTracker() > 0);
  onMouseEnterVolume() {
    this.#mouseTracker.update(state => state + 1);
  }

  onMouseLeaveVolume() {
    setTimeout(() => {
      this.#mouseTracker.update(state => state - 1);
    }, 300);
  }
}
