import { Component, computed, inject } from '@angular/core';
import { IIIFImportService } from 'src/app/iiif/import.service';
import { FluentPipe } from 'src/app/pipes/fluent.pipe';
import { EntityDescriptionService } from 'src/app/services/entity-description/entity-description.service';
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
  #entityDescription = inject(EntityDescriptionService);
  iiif = inject(IIIFImportService);

  display = computed(() => this.#entityDescription.description());
  title = computed(() => this.#processing.entity()?.name ?? '');
}
