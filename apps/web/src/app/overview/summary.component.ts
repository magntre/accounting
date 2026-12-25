import { Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { bankAccounts } from '../bank/bank-api.ts';
import { chart, failure, readOpening } from '../books/books-api.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { firstSteps, summaryLine } from './first-steps.ts';

const unread = (error: unknown) => {
  failure(error);
  return null;
};

@Component({
  selector: 'app-summary',
  imports: [NoticeComponent, RouterLink],
  template: `
    <h1 tabindex="-1">Summary</h1>
    @if (steps.isLoading()) {
      <p role="status">Loading…</p>
    } @else if (steps.error()) {
      <app-notice wrong>We could not load the summary.</app-notice>
      <button type="button" (click)="steps.reload()">Try again</button>
    } @else {
      <table class="rows fit">
        <caption class="muted">{{ line(steps.value() ?? []) }}</caption>
        <thead>
          <tr>
            <th scope="col">Step</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          @for (step of steps.value(); track step.path) {
            <tr>
              <td class="details"><a [routerLink]="step.path">{{ step.label }}</a></td>
              <td>{{ step.state }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
  `,
})
export class SummaryComponent {
  readonly #api = inject(API);
  protected readonly line = summaryLine;
  protected readonly steps = resource({
    loader: async () => {
      const [accounts, { opening }, banks] = await Promise.all([chart(this.#api), readOpening(this.#api), bankAccounts(this.#api).then((held) => held.length, unread)]);
      return firstSteps(accounts, opening, banks);
    },
  });
}
