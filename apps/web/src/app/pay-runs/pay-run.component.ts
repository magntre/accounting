import { Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { payRunName, type PayRunNamed } from '../../../../../libs/api/src/pay-run-name.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { payLabels } from '../books/pay-accounts-texts.ts';
import { API } from '../services.ts';
import { payRun } from './pay-runs-api.ts';
import { money, stateSentence } from './pay-runs-texts.ts';

@Component({
  selector: 'app-pay-run',
  imports: [NoticeComponent, PageComponent, RouterLink],
  template: `
    @let run = found.hasValue() ? found.value() : null;
    <app-page [heading]="run ? 'Pay run ' + named(run, run.decimals) : 'Pay run'">
      <a back routerLink="/purchases/pay-runs"><span aria-hidden="true">‹</span> Pay runs</a>
      <p say>
        @if (run) {
          {{ sentence(run) }}
        }
      </p>
      @if (found.isLoading() && !run) {
        <p class="muted" role="status">Loading…</p>
      } @else if (found.error()) {
        <app-notice wrong>{{ problem() }}</app-notice>
        <p><button type="button" (click)="found.reload()">Try again</button></p>
      } @else if (run) {
        @if (run.state === 'refused' || run.state === 'conflicted') {
          <p><a routerLink="/overview/refused">See Refused bookings</a></p>
        }
        @if (run.state === 'held_account') {
          <p><a routerLink="/settings/payroll">Open Payroll accounts</a></p>
        }
        @if (run.replaces; as earlier) {
          <p>It replaces <a [routerLink]="['/purchases/pay-runs', earlier.id]">the pay run {{ named(earlier, run.decimals) }}</a>.</p>
        }
        @for (later of run.replacedBy; track later.id) {
          <p><a [routerLink]="['/purchases/pay-runs', later.id]">The pay run {{ named(later, run.decimals) }}</a> replaces it.</p>
        }
        @if (run.lines.length) {
          <table class="rows">
            <caption class="muted">What payroll sent</caption>
            <thead>
              <tr>
                <th scope="col">Total</th>
                <th scope="col">Due</th>
                <th scope="col" class="amount">Amount</th>
              </tr>
            </thead>
            <tbody>
              @for (line of run.lines; track line.role) {
                <tr>
                  <td class="details">{{ labels[line.role] }}</td>
                  <td class="day">{{ line.dueDate ? day(line.dueDate) : '' }}</td>
                  <td class="amount">{{ money(line.amount, run.decimals) }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
        @if (run.entry) {
          <table class="rows">
            <caption class="muted">The entry in the books</caption>
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col" class="amount">Debit</th>
                <th scope="col" class="amount">Credit</th>
              </tr>
            </thead>
            <tbody>
              @for (line of run.entry; track $index) {
                <tr>
                  <td class="details">{{ line.name }} <span class="muted code">{{ line.code }}</span></td>
                  <td class="amount">{{ line.side === 'debit' ? money(line.amount, run.decimals) : '' }}</td>
                  <td class="amount">{{ line.side === 'credit' ? money(line.amount, run.decimals) : '' }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
        <p class="muted reference">Payroll's reference: {{ run.id }}</p>
      }
    </app-page>
  `,
  styles: `
    .day {
      white-space: nowrap;
    }
    .reference {
      font-size: 0.8125rem;
      overflow-wrap: anywhere;
    }
  `,
})
export class PayRunComponent {
  readonly id = input.required<string>();
  readonly #api = inject(API);
  protected readonly found = resource({ params: () => this.id(), loader: ({ params }) => payRun(this.#api, params) });
  protected readonly labels = payLabels;
  protected readonly money = money;
  protected readonly sentence = stateSentence;
  protected readonly day = (date: string) => formatDay(date, 0);
  protected readonly named = (run: PayRunNamed, decimals: number) => payRunName(run, this.day, (total) => money(total, decimals));

  protected problem(): string {
    const error = this.found.error();
    return error instanceof ApiError && error.status === 404 ? 'There is no pay run with this reference.' : 'We could not read the pay run.';
  }
}
