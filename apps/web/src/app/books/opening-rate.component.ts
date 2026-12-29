import { Component, input } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import type { RateSaid } from './opening-rates.ts';

@Component({
  selector: 'app-opening-rate',
  imports: [NoticeComponent],
  template: `
    <p class="muted">{{ said().rate }}</p>
    @if (said().far) {
      <app-notice wrong>{{ said().far }}</app-notice>
    }
    @if (said().unchecked) {
      <p class="muted">This rate was not compared: Exchange rates has none for that day, or they could not be read. Check the two amounts.</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
  `,
})
export class OpeningRateComponent {
  readonly said = input.required<RateSaid>();
}
