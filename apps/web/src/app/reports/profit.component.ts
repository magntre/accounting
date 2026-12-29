import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { profitView } from './profit-view.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, periodAsked, reportProblem, today, worthRetrying } from './report-texts.ts';
import type { ApiError } from '../api.ts';
import { generalLedgerExport, profitAndLoss, profitExport, type ProfitAsked } from './reports-api.ts';
import { StatementComponent } from './statement.component.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { DownloadComponent } from './download.component.ts';

@Component({
  selector: 'app-profit',
  imports: [RouterLink, DownloadComponent, BusinessNameComponent, NoticeComponent, StatementComponent, PageComponent],
  template: `
    @let now = store.state();
    @let period = dates();
    <app-page heading="Profit and loss">
      <app-business-name />
      <form bar class="bar no-print" (submit)="show($event, start.value, end.value, earlier.checked, monthly.checked)">
        <label>
          From
          <input #start type="date" required [value]="period.from" />
        </label>
        <label>
          To
          <input #end type="date" required [value]="period.to" />
        </label>
        <label class="check">
          <input #earlier type="checkbox" [checked]="asked.compare" (change)="earlier.checked && (monthly.checked = false)" />
          Compare with a year earlier
        </label>
        <label class="check">
          <input #monthly type="checkbox" [checked]="asked.byMonth" (change)="monthly.checked && (earlier.checked = false)" />
          A column for each month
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
          @for (note of view.notes; track note) {
            <p>{{ note }}</p>
          }
          @if (view.uncoded) {
            <p>{{ view.uncoded }} <a class="no-print" routerLink="/bank/lines">Lines to code</a></p>
          }
          @if (view.empty) {
            <p>No income or expenses are booked in these days.</p>
          }
          @if (view.rows.length) {
            <app-statement [rows]="view.rows" [caption]="view.caption" [compared]="view.compared" [months]="view.months" [headings]="[view.months.length ? 'Total' : view.compared ? 'This period' : 'Amount', 'A year earlier']" [lines]="linesOf" />
          }
          @if (view.unconverted.length) {
            <h2>Not in these totals: other currencies</h2>
            <ul>
              @for (other of view.unconverted; track other.code + other.yearEarlier) {
                <li>{{ other.name }}: {{ other.balance }}</li>
              }
            </ul>
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
            <a [href]="file(period)" download>Download CSV</a>
            <app-download [href]="ledgerFile(period)" name="general-ledger.csv" label="Download general ledger (CSV)" />
          </p>
        }
      }
    </app-page>
  `,
  styleUrls: ['./reports.css', './statement-page.css'],
})
export class ProfitComponent implements OnChanges {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly compare = input<string>();
  readonly byMonth = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((asked: ProfitAsked) => profitAndLoss(this.#api, asked));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? profitView(now.report, this.asked.compare) : undefined;
  });
  protected readonly dates = computed((): ProfitAsked => {
    const now = this.store.state();
    return now.kind === 'ready' ? { ...this.asked, from: now.report.from, to: now.report.to } : this.asked;
  });
  protected readonly problem = (error: ApiError) => reportProblem(error, this.asked.from !== '');
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = profitExport;
  protected readonly ledgerFile = generalLedgerExport;
  protected asked: ProfitAsked = { from: '', to: '', compare: false, byMonth: false };

  ngOnChanges(): void {
    const now = this.#session.state();
    const fallback = today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    const given = dayAsked(this.from()) || dayAsked(this.to());
    this.asked = { ...(given ? periodAsked(this.from(), this.to(), fallback) : { from: '', to: '' }), compare: this.compare() === 'true' && this.byMonth() !== 'true', byMonth: this.byMonth() === 'true' };
    void this.store.load(this.asked);
  }

  protected readonly linesOf = (account: string) => {
    const { from, to, compare } = this.dates();
    return { account, from, to, since: from, asOf: to, compare: compare ? 'true' : null };
  };

  protected show(event: Event, from: string, to: string, compare: boolean, byMonth: boolean): void {
    event.preventDefault();
    if (!from || !to) return;
    if (from === this.asked.from && to === this.asked.to && compare === this.asked.compare && byMonth === this.asked.byMonth) void this.store.load(this.asked);
    else void this.#router.navigate([], { queryParams: { from, to, compare: compare ? 'true' : null, byMonth: byMonth ? 'true' : null } });
  }

  protected print(): void {
    window.print();
  }
}
