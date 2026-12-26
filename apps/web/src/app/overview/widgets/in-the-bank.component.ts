import { Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { accountRows } from '../../bank/accounts-texts.ts';
import { accountViews, balances } from '../../bank/accounts-api.ts';
import { today } from '../../reports/report-texts.ts';
import { API, SESSION } from '../../services.ts';
import { WidgetFrameComponent } from './frame.component.ts';

@Component({
  selector: 'app-in-the-bank',
  imports: [RouterLink, WidgetFrameComponent],
  template: `
    <app-widget-frame key="in-the-bank" [heading]="heading()" [link]="{ path: '/bank/accounts', label: 'Accounts' }" what="the bank balances" [loading]="held.isLoading()" [failed]="!!held.error()" (again)="held.reload()">
      @if (held.hasValue() && held.value().length) {
        <ul aria-labelledby="in-the-bank-heading">
          @for (row of held.value(); track row.id) {
            <li>
              <div>
                <a routerLink="/bank/lines" [queryParams]="{ account: row.id }">{{ row.label }}</a>
                @if (row.asAt) {
                  <span class="detail">At the bank {{ row.bank }} {{ row.asAt }}</span>
                }
              </div>
              <span class="balance">{{ row.books }}</span>
            </li>
          }
        </ul>
      } @else {
        <p>No bank account yet.</p>
      }
    </app-widget-frame>
  `,
  styleUrl: './rows.css',
  styles: `
    :host {
      display: grid;
    }
    .balance {
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
  `,
})
export class InTheBankComponent {
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly heading = input.required<string>();
  protected readonly held = resource({
    loader: async () => {
      const state = await this.#session.load();
      if (state.kind !== 'signed-in') return [];
      const { timeZone } = state.session;
      const [accounts, read] = await Promise.all([accountViews(this.#api), balances(this.#api)]);
      return accountRows(accounts, read, timeZone, Number(today(timeZone).slice(0, 4)));
    },
  });
}
