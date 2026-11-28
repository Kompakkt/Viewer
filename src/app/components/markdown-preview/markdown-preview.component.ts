import { Component, SecurityContext, computed, inject, input } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { marked } from 'marked';

@Component({
  selector: 'app-markdown-preview',
  templateUrl: './markdown-preview.component.html',
  styleUrls: ['./markdown-preview.component.scss'],
  host: {
    '[innerHTML]': 'html()',
  },
})
export class MarkdownPreviewComponent {
  #sanitizer = inject(DomSanitizer);
  markdown = input.required<string>({ alias: 'data' });

  html = computed(() => {
    const markdown = this.markdown().trim();
    if (!markdown) return '';
    return this.#sanitizer.sanitize(SecurityContext.HTML, marked(markdown)) ?? '';
  });
}
