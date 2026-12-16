import { Pipe, PipeTransform } from '@angular/core';
import { formatClock } from '../iiif/timeline';

/** `m:ss` of a time in seconds, e.g. `{{ player.time() | formatClock }}` (see formatClock). */
@Pipe({ name: 'formatClock' })
export class FormatClockPipe implements PipeTransform {
  transform(seconds: number): string {
    return formatClock(seconds);
  }
}
