import { Component, input, output } from '@angular/core';
import { IColor } from '@kompakkt/common';
import { ColorChromeModule } from 'ngx-color/chrome';

/**
 * Standalone wrapper around the ngx-color picker. ngx-color ships NgModule
 * components, which @defer cannot split off; this wrapper lets the color field
 * load the picker only when its popover opens for the first time.
 */
@Component({
  selector: 'app-color-picker',
  imports: [ColorChromeModule],
  template: `<color-chrome
    [color]="color()"
    [disableAlpha]="disableAlpha()"
    (onChange)="pick.emit($event)"
  />`,
})
export class ColorPickerComponent {
  color = input.required<IColor>();
  disableAlpha = input(false);
  pick = output<{ color: { rgb: IColor } }>();
}
