import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { dayAsked, reportProblem, today, worthRetrying } from './report-texts.ts';
import { ReportStore } from './report-state.ts';
import { trialBalance, trialBalanceExport } from './reports-api.ts';
import { trialBalanceView } from './trial-balance-view.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-trial-balance',
  imports: [BusinessNameComponent, NoticeComponent, RouterLink, PageComponent],
  template: `
    @let now = store.state();
    <app-page heading="Trial balance">
      <app-business-name />
      <form bar class="bar no-print" (submit)="show($event, date.value)">
        <label>
          As at the end of
          <input #date type="date" required [value]="asked" />
        </label>
        <button type="submit">Show</button>
      </form>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Adding up…</p>
        }
        @case ('failed') {
          <app-notice wrong>
            {{ problem(now.error) }}
            @if (now.error.requestId && worthRetrying(now.error)) {
              Reference: {{ now.error.requestId }}
            }
          </app-notice>
          @if (worthRetrying(now.error)) {
            <p><button type="button" (click)="store.load(asked)">Try again</button></p>
          }
        }
        @case ('ready') {
          @let view = shown()!;
          <p>{{ view.title }}</p>
          @for (warning of view.warnings; track warning) {
            <app-notice wrong>{{ warning }}</app-notice>
          }
          @if (view.waiting) {
            <p>{{ view.waiting }}</p>
          }
          @if (view.closed) {
            <p>{{ view.closed }}</p>
          }
          @if (view.empty) {
            <p>Nothing is booked up to this day.</p>
          }
          @for (table of view.tables; track table.currency) {
            @if (table.wrong) {
              <app-notice wrong>{{ table.wrong }}</app-notice>
            }
            <table class="rows" role="table">
              <caption class="muted">{{ table.caption }}</caption>
              <thead>
                <tr role="row">
                  <th scope="col" role="columnheader" class="day">Code</th>
                  <th scope="col" role="columnheader" class="details">Account</th>
                  <th scope="col" role="columnheader" class="amount">Debit</th>
                  <th scope="col" role="columnheader" class="amount">Credit</th>
                </tr>
              </thead>
              <tbody>
                @for (row of table.rows; track row.key) {
                  <tr role="row">
                    <td role="cell" class="day">{{ row.code }}</td>
                    <td role="cell" class="details">
                      @if (row.code) {
                        <a routerLink="/reports/account-lines" [queryParams]="{ account: row.code, to: now.report.date, asOf: now.report.date }">{{ row.name }}</a>
                      } @else {
                        {{ row.name }}
                      }
                    </td>
                    <td role="cell" class="amount">{{ row.debit }}</td>
                    <td role="cell" class="amount">{{ row.credit }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr role="row">
                  <th scope="row" role="rowheader" colspan="2">Total</th>
                  <td role="cell" class="amount">{{ table.debits }}</td>
                  <td role="cell" class="amount">{{ table.credits }}</td>
                </tr>
              </tfoot>
            </table>
            @if (table.unchecked) {
              <p class="muted">{{ table.unchecked }}</p>
            }
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
            <a [href]="file(now.report.date)" download>Download CSV</a>
          </p>
        }
      }
    </app-page>
  `,
  styleUrl: './reports.css',
})
export class TrialBalanceComponent implements OnChanges {
  readonly date = input<string>();
  readonly #api = inject(API);
  protected readonly store = new ReportStore((date: string) => trialBalance(this.#api, date));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? trialBalanceView(now.report) : undefined;
  });
  protected readonly problem = reportProblem;
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = trialBalanceExport;
  protected asked = '';
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);

  ngOnChanges(): void {
    const now = this.#session.state();
    this.asked = dayAsked(this.date()) ?? today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    void this.store.load(this.asked);
  }

  protected show(event: Event, date: string): void {
    event.preventDefault();
    if (!date) return;
    if (date === this.asked) void this.store.load(date);
    else void this.#router.navigate([], { queryParams: { date } });
  }

  protected print(): void {
    window.print();
  }
}
