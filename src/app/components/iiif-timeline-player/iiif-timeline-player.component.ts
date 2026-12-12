import { Component, inject } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { IIIFImportService } from '../../iiif/import.service';
import { formatClock } from '../../iiif/timeline';
import { TimelinePlayerService } from '../../iiif/timeline-player.service';

/** Play, pause, stop and seek in the timeline of an imported IIIF Scene with a duration. */
@Component({
  selector: 'app-iiif-timeline-player',
  templateUrl: './iiif-timeline-player.component.html',
  styleUrl: './iiif-timeline-player.component.scss',
  imports: [MatIcon],
})
export class IiifTimelinePlayerComponent {
  iiif = inject(IIIFImportService);
  player = inject(TimelinePlayerService);
  formatClock = formatClock;

  onSeek(event: Event) {
    this.player.seek(Number((event.target as HTMLInputElement).value));
  }
}
