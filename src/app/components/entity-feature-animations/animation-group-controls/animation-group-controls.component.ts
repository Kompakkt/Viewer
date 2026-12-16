import { Component, input, output } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { AnimationGroup } from '@babylonjs/core';
import { ButtonComponent, TooltipDirective } from '@kompakkt/komponents';
import { FluentPipe } from '../../../pipes/fluent.pipe';

@Component({
  selector: 'app-animation-group-controls',
  templateUrl: './animation-group-controls.component.html',
  styleUrls: ['./animation-group-controls.component.scss'],

  imports: [MatIcon, ButtonComponent, FluentPipe, TooltipDirective],
})
export class AnimationGroupControlsComponent {
  readonly target = input.required<AnimationGroup>();
  readonly isActive = input<boolean>(false);
  readonly isAnnotationMode = input<boolean>(false);

  readonly play = output<AnimationGroup>();
  readonly playReverse = output<AnimationGroup>();
  readonly stop = output<void>();
  readonly addToSequenceEditor = output<AnimationGroup>();
}
