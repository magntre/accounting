import { Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { bankAccounts } from '../bank/bank-api.ts';
import { chart, failure, readOpening } from '../books/books-api.ts';
import { API } from '../services.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { firstSteps, unfinished } from './first-steps.ts';
import { InTheBankComponent } from './widgets/in-the-bank.component.ts';
import { ProfitWidgetComponent } from './widgets/profit.component.ts';
import { visibleWidgets } from './widgets/registry.ts';
import { WhatWaitsComponent } from './widgets/what-waits.component.ts';

const unread = (error: unknown) => {
  failure(error);
  return null;
};

@Component({
  selector: 'app-summary',
  imports: [NoticeComponent, RouterLink, PageComponent, WhatWaitsComponent, InTheBankComponent, ProfitWidgetComponent],
  template: `
    <app-page heading="Summary">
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
    </app-page>
    <div class="widgets">
      @for (widget of shown; track widget.id) {
        @switch (widget.id) {
          @case ('what-waits') {
            <app-what-waits [class.full]="widget.size === 'full'" [heading]="widget.title" />
          }
          @case ('in-the-bank') {
            <app-in-the-bank [class.full]="widget.size === 'full'" [heading]="widget.title" />
          }
          @case ('profit') {
            <app-profit-widget [class.full]="widget.size === 'full'" [heading]="widget.title" />
          }
        }
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    h2 {
      margin: 0 0 var(--s2);
      font-size: var(--body);
    }
    .widgets {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--s2);
    }
    @media screen and (min-width: 64rem) {
      .widgets {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .full {
        grid-column: 1 / -1;
      }
    }
  `,
})
export class SummaryComponent {
  readonly #api = inject(API);
  protected readonly shown = visibleWidgets(() => true);
  protected readonly unfinished = unfinished;
  protected readonly steps = resource({
    loader: async () => {
      const [accounts, { opening }, banks] = await Promise.all([chart(this.#api), readOpening(this.#api), bankAccounts(this.#api).then((held) => held.length, unread)]);
      return firstSteps(accounts, opening, banks);
    },
  });
}
