import { Component, computed, inject } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { OverlayService } from '../../services/overlay/overlay.service';
import { ProcessingService } from '../../services/processing/processing.service';
import { SequenceEditorService } from '../../services/sequence-editor.service';
import { TimelinePlayerService } from '../../iiif/timeline-player.service';
import { FormatClockPipe } from '../../pipes/format-clock.pipe';

/** Play, pause, stop and seek in the timeline of an imported IIIF Scene with a duration. */
@Component({
  selector: 'app-iiif-timeline-player',
  templateUrl: './iiif-timeline-player.component.html',
  styleUrl: './iiif-timeline-player.component.scss',
  imports: [MatIcon, FormatClockPipe],
})
export class IiifTimelinePlayerComponent {
  player = inject(TimelinePlayerService);
  #overlay = inject(OverlayService);
  #processing = inject(ProcessingService);
  #sequences = inject(SequenceEditorService);
  /** the Sequence Editor is visible with the IIIF sequence: it plays the timeline instead */
  hidden = computed(() => {
    const sidenav = this.#overlay.sidenav();
    return (
      !!sidenav?.open &&
      sidenav.mode === 'animations' &&
      this.#processing.mode() === 'annotation' &&
      this.#sequences.isIIIFActive()
    );
  });

  onSeek(event: Event) {
    this.player.seek(Number((event.target as HTMLInputElement).value));
  }
}
