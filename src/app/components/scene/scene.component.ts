import {
  AfterViewInit,
  Component,
  computed,
  effect,
  inject,
  signal,
  viewChild,
  ViewContainerRef,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { AnnotationService } from '../../services/annotation/annotation.service';
import { BabylonService } from '../../services/babylon/babylon.service';
import { ProcessingService } from '../../services/processing/processing.service';
import { IIIFImportService } from '../../iiif/import.service';
import { TimelinePlayerService } from '../../iiif/timeline-player.service';
import { IiifTimelineEditorComponent } from '../iiif-timeline-editor/iiif-timeline-editor.component';
import { IiifTimelinePlayerComponent } from '../iiif-timeline-player/iiif-timeline-player.component';
import { OverlayService } from '../../services/overlay/overlay.service';
import { AnnotationMarkerComponent } from '../entity-feature-annotations/annotation/annotation-marker.component';
import { AnnotationComponent } from '../entity-feature-annotations/annotation/annotation.component';
import { AnnotationwalkthroughComponent } from '../entity-feature-annotations/annotationwalkthrough/annotationwalkthrough.component';
import { MenuComponent } from '../menu/menu.component';
import { SidenavMenuComponent } from '../sidenav-menu/sidenav-menu.component';
import { SidenavComponent } from '../sidenav/sidenav.component';
import { defer, filter, first, from, map, of } from 'rxjs';
import { ButtonComponent, ButtonRowComponent } from '@kompakkt/komponents';
import { GuideComponent } from '../guide/guide.component';
import { BottomSheetComponent } from '../bottom-sheet/bottom-sheet.component';
import { MediaPlayerMenuComponent } from '../media-player-menu/media-player-menu.component';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { DialogIiifImportComponent } from '../dialogs/dialog-iiif-import/dialog-iiif-import.component';

@Component({
  selector: 'app-scene',
  templateUrl: './scene.component.html',
  styleUrls: ['./scene.component.scss'],
  imports: [
    AnnotationComponent,
    AnnotationMarkerComponent,
    AnnotationwalkthroughComponent,
    MenuComponent,
    SidenavMenuComponent,
    SidenavComponent,
    ButtonComponent,
    ButtonRowComponent,
    MediaPlayerMenuComponent,
    GuideComponent,
    BottomSheetComponent,
    DialogIiifImportComponent,
    IiifTimelineEditorComponent,
    IiifTimelinePlayerComponent,
  ],

  host: {
    '[style.--bottom-sheet-offset.px]': 'offsetBinding()',
    '(window:resize)': 'this.babylon.resize()',
  },
})
export class SceneComponent implements AfterViewInit {
  #viewContainerRef = inject(ViewContainerRef);
  #route = inject(ActivatedRoute);
  babylon = inject(BabylonService);

  #afterInit = signal(false);
  #router = inject(Router);
  // `route.queryParams` first emits `{}` before the initial navigation has finished, so a
  // `?manifest=` (or `?entity=`) URL would bootstrap without its parameters. Wait for the
  // first NavigationEnd and read the parameters from the snapshot (works with and without params).
  #queryParams = toSignal(
    defer(() =>
      this.#router.navigated
        ? of(null)
        : this.#router.events.pipe(filter(event => event instanceof NavigationEnd)),
    ).pipe(
      first(),
      map(() => this.#route.snapshot.queryParams),
    ),
  );
  #bootstrapRef = effect(() => {
    const params = this.#queryParams();
    const afterInit = this.#afterInit();
    if (!afterInit || !params) return;
    this.babylon.attachCanvas(this.#viewContainerRef);
    this.#bootstrapRef.destroy();
    return this.processing.bootstrap(params).then(() => {
      this.babylon.resize();
    });
  });

  processing = inject(ProcessingService);
  iiifImport = inject(IIIFImportService);
  timelinePlayer = inject(TimelinePlayerService);
  annotations = inject(AnnotationService);

  #overlay = inject(OverlayService);

  #initialParams = new URLSearchParams(window.location.search);

  showIiifImportPanel =
    this.#initialParams.get('mode') === 'iiif-demo' && !this.hasInitialManifestParam();

  // TODO: Move this decision to a BottomSheetService for centralized decisions
  #isSequenceEditorVisible = computed(
    () =>
      this.#overlay.sidenav()?.mode === 'animations' &&
      this.#overlay.sidenav()?.open &&
      this.processing.mode() === 'annotation',
  );

  bottomSheetEl = viewChild<BottomSheetComponent>('bottomSheet');

  #actualOffset = signal(0);
  offsetBinding = computed(() => (this.#isSequenceEditorVisible() ? this.#actualOffset() : 0));

  _bottomSheetObserverRef = effect(() => {
    const bottomSheet = this.bottomSheetEl();
    if (!bottomSheet) return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const size = entry.borderBoxSize.at(0);
        if (size) this.#actualOffset.set(size.blockSize);
      }
    });
    observer.observe(bottomSheet.nativeElement, { box: 'border-box' });
    return () => observer.disconnect();
  });

  #webGpuSupport$ = from(this.babylon.checkWebGPUSupport());
  #webGpuSupport = toSignal(this.#webGpuSupport$);
  #webGpuNeeded = computed(() => this.processing.mediaType() === 'splat');
  #webGpuWarningIgnored = signal<boolean>(
    (() => {
      // Check if the user has ignored the WebGPU warning && if the last ignore is older than 1 month
      const ignored = localStorage.getItem('webGpuWarningIgnored');
      try {
        const date = new Date(ignored ?? '');
        const now = new Date();
        return date.getTime() + 30 * 24 * 60 * 60 * 1000 < now.getTime();
      } catch {
        return false;
      }
    })(),
  );
  showWebGPUUnsupportedWarning = computed(() => {
    return !this.#webGpuSupport() && this.#webGpuNeeded() && !this.#webGpuWarningIgnored();
  });

  /** Comments of an imported IIIF Scene are hidden outside their interval of its timeline. */
  isCommentShown(annotation: { _id?: unknown }) {
    return !this.timelinePlayer.hiddenComments().has(String(annotation._id));
  }

  ignoreWebGPUWarning() {
    this.#webGpuWarningIgnored.set(true);
    localStorage.setItem('webGpuWarningIgnored', new Date().toISOString());
  }

  ngAfterViewInit() {
    this.#afterInit.set(true);
  }

  selectIIIFCamera(event: Event) {
    this.iiifImport.selectCameraChoice((event.target as HTMLSelectElement).value);
  }

  private hasInitialManifestParam() {
    return this.#initialParams.has('manifest') || this.#initialParams.has('document');
  }
}
