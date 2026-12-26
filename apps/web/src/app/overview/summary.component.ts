import { Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { bankAccounts } from '../bank/bank-api.ts';
import { chart, failure, readOpening } from '../books/books-api.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { firstSteps, summaryLine } from './first-steps.ts';
import { whatWaits } from './waiting.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

const unread = (error: unknown) => {
  failure(error);
  return null;
};

@Component({
  selector: 'app-summary',
  imports: [NoticeComponent, RouterLink, PageComponent],
  template: `
    <app-page heading="Summary">
      <div class="start">
        @if (waits.isLoading()) {
          <p role="status">Looking for what waits…</p>
        } @else if (waits.value(); as found) {
          @for (name of found.unread; track name) {
            <app-notice wrong>We could not read {{ name }}.</app-notice>
          }
          @if (found.unread.length) {
            <button type="button" (click)="waits.reload()">Try again</button>
          }
          @if (found.waiting.length) {
            <ul aria-label="What waits">
              @for (row of found.waiting; track row.text) {
                <li [class.late]="row.late"><a [routerLink]="row.path" [queryParams]="row.account ? { account: row.account } : null">{{ row.text }}</a></li>
              }
            </ul>
          } @else if (!found.unread.length) {
            <p>No bank lines, held invoices or GST returns are waiting.</p>
          }
        } @else {
          <app-notice wrong>We could not read what waits.</app-notice>
          <button type="button" (click)="waits.reload()">Try again</button>
        }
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
      </div>
    </app-page>
  `,
  styles: `
    .start {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      padding: var(--s1) 0;
    }
    .late a {
      color: var(--late);
    }
  `,
})
export class SummaryComponent {
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  protected readonly line = summaryLine;
  protected readonly waits = resource({
    loader: async () => {
      const state = await this.#session.load();
      if (state.kind !== 'signed-in') return undefined;
      return whatWaits(this.#api, state.session.currency, today(state.session.timeZone));
    },
  });
  protected readonly steps = resource({
    loader: async () => {
      const [accounts, { opening }, banks] = await Promise.all([chart(this.#api), readOpening(this.#api), bankAccounts(this.#api).then((held) => held.length, unread)]);
      return firstSteps(accounts, opening, banks);
    },
  });
}
