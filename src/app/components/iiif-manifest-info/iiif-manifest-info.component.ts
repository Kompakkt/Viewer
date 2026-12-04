import { Component, computed, inject } from '@angular/core';
import { FluentPipe } from 'src/app/pipes/fluent.pipe';
import { ProcessingService } from 'src/app/services/processing/processing.service';

/**
 * Descriptive information of the entity (summary, metadata, attribution, rights, provider, links),
 * shown in the sidenav in the viewer's language: that of an imported IIIF manifest, or that of the
 * digital entity of a Kompakkt object.
 */
@Component({
  selector: 'app-iiif-manifest-info',
  templateUrl: './iiif-manifest-info.component.html',
  styleUrls: ['./iiif-manifest-info.component.scss'],
  imports: [FluentPipe],
})
export class IiifManifestInfoComponent {
  #processing = inject(ProcessingService);

  display = computed(() => this.#processing.entityDescription());
  title = computed(() => this.#processing.entity()?.name ?? '');
}
