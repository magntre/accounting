import { Component, computed, input } from '@angular/core';
import { qrDrawing } from './qr.ts';

@Component({
  selector: 'app-qr',
  template: `
    @let drawn = drawing();
    <svg [attr.viewBox]="'0 0 ' + drawn.size + ' ' + drawn.size" role="img" [attr.aria-label]="label()" shape-rendering="crispEdges">
      <rect width="100%" height="100%" fill="#fff" />
      <path [attr.d]="drawn.path" fill="#000" />
    </svg>
  `,
  styles: `
    svg {
      display: block;
      width: 100%;
      max-width: 14rem;
    }
  `,
})
export class QrComponent {
  readonly text = input.required<string>();
  readonly label = input.required<string>();
  protected readonly drawing = computed(() => qrDrawing(this.text()));
}
