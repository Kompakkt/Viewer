import { KeyValuePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal, OnDestroy } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { ButtonComponent, TooltipDirective } from '@kompakkt/komponents';
import { FluentPipe } from '../../pipes/fluent.pipe';
import { BabylonService } from '../../services/babylon/babylon.service';
import { MessageService } from '../../services/message/message.service';
import { OverlayService } from '../../services/overlay/overlay.service';
import { ProcessingService } from '../../services/processing/processing.service';
import type { QualitySetting } from '../../services/processing/viewer-state';
import { TranslateService } from '../../services/translate/translate.service';
import { UserdataService } from '../../services/userdata/userdata.service';
import { CameraSettingsComponent } from './camera-settings/camera-settings.component';
import { fromEvent, Subscription } from 'rxjs';
import fscreen from 'fscreen';
import { languageNames } from 'src/app/services/translate/translate.config';

@Component({
  selector: 'app-menu',
  templateUrl: './menu.component.html',
  styleUrls: ['./menu.component.scss'],
  imports: [
    MatIconModule,
    CameraSettingsComponent,
    MatMenuModule,
    KeyValuePipe,
    FluentPipe,
    TooltipDirective,
    ButtonComponent,
  ],
  host: {
    '[class.is-resizing]': 'isResizing()',
  },
})
export class MenuComponent implements OnInit, OnDestroy {
  processing = inject(ProcessingService);
  babylon = inject(BabylonService);
  userdata = inject(UserdataService);
  translateService = inject(TranslateService);
  #message = inject(MessageService);
  #overlay = inject(OverlayService);

  isResizing = computed(() => this.#overlay.panelResizing());

  isFullscreen = signal(false);
  isFullscreenCapable = signal(fscreen.fullscreenEnabled);

  languages = signal(languageNames);

  qualities = computed(() => {
    const entity = this.processing.entity();
    if (!entity) return undefined;
    return {
      low: entity.processed.low !== entity.processed.medium,
      medium: entity.processed.medium !== entity.processed.low,
      high: entity.processed.high !== entity.processed.medium,
    };
  });

  #fscreenSubscription?: Subscription;
  ngOnInit() {
    this.#fscreenSubscription = fromEvent(fscreen, 'fullscreenchange').subscribe(() => {
      this.isFullscreen.set(!!fscreen.fullscreenElement);
    });
    this.isFullscreenCapable.set(fscreen.fullscreenEnabled);
  }

  ngOnDestroy() {
    this.#fscreenSubscription?.unsubscribe();
  }

  updateEntityQuality(nextQuality: QualitySetting) {
    const currentQuality = this.processing.quality();
    const entity = this.processing.entity();
    if (nextQuality === currentQuality) return;
    if (!entity?.processed?.[nextQuality]) return;

    this.processing.updateEntityQuality(nextQuality);
    return this.processing.loadEntity(entity);
  }

  toggleFullscreen() {
    // BabylonJS' this.engine.switchFullscreen(false); creates a fullscreen without our menu.
    // To display the menu, we have to switch to fullscreen on our own.
    if (this.isFullscreen()) {
      fscreen.exitFullscreen();
    } else {
      fscreen.requestFullscreen(document.body);
    }
  }

  openLoginExplanation() {
    this.#message.info('You are logged in, that is required here.');
  }
}
