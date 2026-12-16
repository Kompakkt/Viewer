import { Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { ButtonComponent, TooltipDirective } from '@kompakkt/komponents';
import { FluentPipe } from '../../pipes/fluent.pipe';
import { OverlayService } from '../../services/overlay/overlay.service';
import { ProcessingService } from '../../services/processing/processing.service';
import { EntityDescriptionService } from '../../services/entity-description/entity-description.service';
import { IIIFImportService } from 'src/app/iiif/import.service';
import { AnnotationService } from 'src/app/services/annotation/annotation.service';

@Component({
  selector: 'app-sidenav-menu',
  templateUrl: './sidenav-menu.component.html',
  styleUrls: ['./sidenav-menu.component.scss'],
  imports: [MatIconModule, FluentPipe, TooltipDirective, ButtonComponent],
  host: {
    '[class.is-open]': 'isOpen()',
    '[class.disabled]': 'isDisabled()',
    '[class.is-resizing]': 'isResizing()',
  },
})
export class SidenavMenuComponent {
  #annotation = inject(AnnotationService);
  iiif = inject(IIIFImportService);
  overlay = inject(OverlayService);
  processing = inject(ProcessingService);
  entityDescription = inject(EntityDescriptionService);

  mode = computed(() => this.overlay.sidenav()?.mode);
  isOpen = computed(() => this.overlay.sidenav()?.open && this.mode() !== '');
  isResizing = computed(() => this.overlay.panelResizing());
  isDisabled = computed(() => {
    const isRepositioning = this.#annotation.isRepositioning();
    return isRepositioning;
  });
}
