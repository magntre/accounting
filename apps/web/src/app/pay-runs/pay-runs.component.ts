import { Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { payRuns } from './pay-runs-api.ts';
import { money, sharedDates, shortStates } from './pay-runs-texts.ts';

@Component({
  selector: 'app-pay-runs',
  imports: [NoticeComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Pay runs">
      <p say class="muted">The pay runs a payroll system has sent, as totals. Pay for each person stays in payroll.</p>
      @if (session.may('payroll.accounts.read')) {
        <p><a routerLink="/settings/payroll">Payroll accounts</a></p>
      }
      @if (found.isLoading() && !found.hasValue()) {
        <p class="muted" role="status">Loading…</p>
      } @else if (found.error()) {
        <app-notice wrong>We could not read the pay runs.</app-notice>
        <p><button type="button" (click)="found.reload()">Try again</button></p>
      } @else if (found.value(); as list) {
        @if (!list.runs.length) {
          <p>No pay run has been sent yet.</p>
        } @else {
          @if (list.total > list.runs.length) {
            <p>Showing the latest {{ list.runs.length }} of {{ list.total }}.</p>
          }
          <table class="rows">
            <thead>
              <tr>
                <th scope="col">Paid</th>
                <th scope="col">State</th>
                <th scope="col" class="amount">Cost</th>
              </tr>
            </thead>
            <tbody>
              @for (run of list.runs; track run.id) {
                <tr>
                  <td><a [routerLink]="['/purchases/pay-runs', run.id]">{{ day(run.payDate) }}</a>@if (shared(list.runs).has(run.payDate)) {<div class="muted">{{ run.id }}</div>}</td>
                  <td>{{ states[run.state] }}</td>
                  <td class="amount">{{ money(run.cost, run.decimals) }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      }
    </app-page>
  `,
})
export class PayRunsComponent {
  readonly #api = inject(API);
  protected readonly session = journalSession();
  protected readonly shared = sharedDates;
  protected readonly found = resource({ loader: () => payRuns(this.#api) });
  protected readonly states = shortStates;
  protected readonly money = money;
  protected readonly day = (date: string) => formatDay(date, 0);
}
