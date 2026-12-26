import { Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { bankAccounts } from '../bank/bank-api.ts';
import { chart, failure, readOpening } from '../books/books-api.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { menuFigures } from './figures-api.ts';
import { firstSteps, unfinished } from './first-steps.ts';
import { waitingRows } from './waiting.ts';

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
        @if (steps.error()) {
          <app-notice wrong>We could not read your first steps.</app-notice>
          <button type="button" (click)="steps.reload()">Try again</button>
        } @else if (unfinished(steps.value())) {
          <section aria-labelledby="steps-heading">
            <h2 id="steps-heading">First steps</h2>
            <table class="rows fit" aria-labelledby="steps-heading">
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
          </section>
        }
        <section aria-labelledby="waits-heading">
          <h2 id="waits-heading">What waits</h2>
          @if (waits.isLoading()) {
            <p role="status">Looking for what waits…</p>
          } @else if (waits.error()) {
            <app-notice wrong>We could not read what waits.</app-notice>
            <button type="button" (click)="waits.reload()">Try again</button>
          } @else if (waits.value()?.length) {
            <ul aria-labelledby="waits-heading">
              @for (row of waits.value(); track row.label) {
                <li [class.late]="row.late">
                  <div>
                    @if (row.path) {
                      <a [routerLink]="row.path" [queryParams]="row.account ? { account: row.account } : null">{{ row.label }}</a>
                    } @else {
                      <span>{{ row.label }}</span>
                    }
                    <span class="detail">{{ row.detail }}</span>
                  </div>
                  <span class="count">{{ row.count }}</span>
                </li>
              }
            </ul>
          } @else {
            <p>Nothing is waiting.</p>
          }
        </section>
      </div>
    </app-page>
  `,
  styles: `
    .start {
      display: flex;
      flex-direction: column;
      gap: var(--s6);
      max-width: 44rem;
    }
    h2 {
      margin: 0 0 var(--s2);
      font-size: var(--body);
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      justify-content: space-between;
      align-items: start;
      gap: var(--s4);
      padding: var(--s2) 0;
      border-bottom: 1px solid var(--line);
    }
    li:last-child {
      border-bottom: 0;
    }
    li div {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .detail {
      display: block;
      color: var(--ink-2);
      font-size: var(--label);
    }
    .late .detail {
      color: var(--late);
    }
    .count {
      font-size: var(--figure);
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class SummaryComponent {
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  protected readonly unfinished = unfinished;
  protected readonly waits = resource({
    loader: async () => {
      const state = await this.#session.load();
      if (state.kind !== 'signed-in') return [];
      return waitingRows(await menuFigures(this.#api), today(state.session.timeZone));
    },
  });
  protected readonly steps = resource({
    loader: async () => {
      const [accounts, { opening }, banks] = await Promise.all([chart(this.#api), readOpening(this.#api), bankAccounts(this.#api).then((held) => held.length, unread)]);
      return firstSteps(accounts, opening, banks);
    },
  });
}
