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
import { Sound } from '@babylonjs/core';
import { ButtonComponent, SliderComponent } from '@kompakkt/komponents';
import { fromEvent, interval, Subscription } from 'rxjs';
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

  mediaElement = computed(() => {
    return this.#babylon.containers.video()?.video ?? this.#babylon.containers.audio()?.audio;
  });
  #mediaElSubscriptions: Subscription[] = [];
  _mediaElChangedRef = effect(() => {
    const el = this.mediaElement();
    this.#mediaElSubscriptions.forEach(sub => sub.unsubscribe());
    this.#mediaElSubscriptions = [];
    this.currentTime.set(0);
    if (el instanceof Sound) {
      // Sound exposes no change events, so its playback state is polled
      this.#syncSound(el);
      this.#mediaElSubscriptions.push(interval(100).subscribe(() => this.#syncSound(el)));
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
    if (el instanceof Sound) {
      return el.getAudioBuffer()?.duration ?? 0;
    } else {
      return el.duration;
    }
  });
  isPlaying = signal(false);
  currentTime = signal(0);
  currentVolumePercentage = signal(0);
  playPercentage = signal(0);

  #syncSound(sound: Sound) {
    this.isPlaying.set(sound.isPlaying);
    this.currentTime.set(this.#position(sound.currentTime));
    this.currentVolumePercentage.set(sound.getVolume() * 100);
    this.playPercentage.set(this.#playPercentage());
  }

  #syncVideo() {
    const el = this.mediaElement();
    if (!el || el instanceof Sound) return;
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
    return (this.#position(el.currentTime) / duration) * 100;
  }

  #currentVolumePercentageGetter() {
    const el = this.mediaElement();
    if (!el) return 0;
    if (el instanceof Sound) {
      return el.getVolume() * 100;
    } else {
      return el.volume * 100;
    }
  }

  togglePlay() {
    const el = this.mediaElement();
    if (!el) return;
    void (this.isPlaying() ? el.pause() : el.play());
  }

  setVolume(percentage: number) {
    const el = this.mediaElement();
    if (!el) return;
    const volume = percentage / 100;
    if (el instanceof Sound) {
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
    if (el instanceof Sound) {
      this.#seekSound(el, newTime);
    } else {
      el.currentTime = newTime;
    }
    this.currentTime.set(this.#position(newTime));
    this.playPercentage.set(this.#playPercentage());
  }

  #seekSound(sound: Sound, time: number) {
    // The v1 Sound API has no seek, but the AudioV2 instance it wraps does
    const audioV2 = (sound as unknown as { _soundV2?: { currentTime: number } })._soundV2;
    if (audioV2) audioV2.currentTime = time;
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
