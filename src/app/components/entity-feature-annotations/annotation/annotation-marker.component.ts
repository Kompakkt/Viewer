import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { IAnnotation } from '@kompakkt/common';

import { AnnotationService } from '../../../services/annotation/annotation.service';
import { MarkerProjectionService } from '../../../services/annotation/marker-projection.service';
import { ProcessingService } from '../../../services/processing/processing.service';

@Component({
  selector: 'app-annotation-marker',
  templateUrl: './annotation-marker.component.html',
  styleUrls: ['./annotation-marker.component.scss'],
})
export class AnnotationMarkerComponent implements OnInit {
  annotationService = inject(AnnotationService);
  dialog = inject(MatDialog);
  processing = inject(ProcessingService);
  #projection = inject(MarkerProjectionService);

  entityFileName = input<string>();
  annotation = input.required<IAnnotation>();
  isHidden = computed(() => {
    const annotation = this.annotation();
    const hidden = this.annotationService.hiddenAnnotations();
    return hidden.includes(annotation._id.toString());
  });

  positionData = computed(() => {
    const annotation = this.annotation();
    const point = this.#projection.positions().get(annotation._id.toString());
    if (!point) return { top: 0, left: 0, z: 0, behind: false };
    const { width, height } = this.#projection.viewportSize();
    return {
      top:
        point.top < 0
          ? 0
          : point.top + this.markerSize > height
            ? height - this.markerSize
            : point.top,
      left:
        point.left < 0
          ? 0
          : point.left + this.markerSize > width
            ? width - this.markerSize
            : point.left,
      z: point.z,
      behind: point.behind,
    };
  });

  markerSize = 32;

  selectedAnnotation = signal<IAnnotation | undefined>(undefined);

  constructor() {
    effect(() => {
      const annotation = this.annotation();
      this.#projection.register(annotation._id.toString(), `${annotation._id}_marker`);
    });
    inject(DestroyRef).onDestroy(() => {
      this.#projection.unregister(this.annotation()._id.toString());
    });
  }

  ngOnInit() {
    if (!this.annotation) {
      console.error('AnnotationComponent without annotation', this);
      throw new Error('AnnotationComponent without annotation');
    }
  }

  selectAnnotation(annotation: IAnnotation) {
    this.selectedAnnotation.set(annotation);
    this.annotationService.setSelectedAnnotation(annotation._id.toString());
  }
}
