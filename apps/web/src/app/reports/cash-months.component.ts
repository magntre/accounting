import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import type { ApiError } from '../api.ts';
import { API, SESSION } from '../services.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { cashMonthsView } from './cash-months-view.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, periodAsked, reportProblem, today, worthRetrying } from './report-texts.ts';
import { cashMonths, cashMonthsExport, type CashAsked } from './reports-api.ts';
import { StatementComponent } from './statement.component.ts';

@Component({
  selector: 'app-cash-months',
  imports: [RouterLink, BusinessNameComponent, NoticeComponent, PageComponent, StatementComponent],
  template: `
    @let now = store.state();
    @let period = dates();
    <app-page heading="Cash in and out">
      <app-business-name />
      <form bar class="bar no-print" (submit)="show($event, start.value, end.value)">
        <label>
          From
          <input #start type="date" required [value]="period.from" />
        </label>
        <label>
          To
          <input #end type="date" required [value]="period.to" />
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
          <p>{{ view.accounts }}</p>
          @if (view.uncoded) {
            <p>{{ view.uncoded }} <a class="no-print" routerLink="/bank/lines">Lines to code</a></p>
          }
          @if (view.unconverted) {
            <p>{{ view.unconverted }}</p>
          }
          @if (view.still) {
            <p>{{ view.still }}</p>
          }
          @if (view.rows.length) {
            <app-statement [rows]="view.rows" [caption]="view.caption" [compared]="false" [months]="view.months" [headings]="[view.heading, '']" [lines]="linesOf" />
            <p class="muted">Money moved between these accounts is in neither total: it has a row of its own only where it is still on its way at a month’s end, or went to or came from an account in another currency. A paid invoice or bill is listed under money owed to you or by you, not under its sales or expense account. A name opens all the entries of that account, also those where no money moved, so their sum can differ from the figure here.</p>
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
            <a [href]="file(period)" download>Download CSV</a>
          </p>
        }
      }
    </app-page>
  `,
  styleUrls: ['./reports.css'],
})
export class CashMonthsComponent implements OnChanges {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((asked: CashAsked) => cashMonths(this.#api, asked));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? cashMonthsView(now.report) : undefined;
  });
  protected readonly dates = computed((): CashAsked => {
    const now = this.store.state();
    return now.kind === 'ready' ? { from: now.report.from, to: now.report.to } : this.asked;
  });
  protected readonly problem = (error: ApiError) =>
    error.details.some(({ code }) => code === 'too_large') ? 'There are too many entries to add up at once. Choose a shorter period.' : reportProblem(error, this.asked.from !== '');
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = cashMonthsExport;
  protected asked: CashAsked = { from: '', to: '' };

  ngOnChanges(): void {
    const now = this.#session.state();
    const fallback = today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    const given = dayAsked(this.from()) || dayAsked(this.to());
    this.asked = given ? periodAsked(this.from(), this.to(), fallback) : { from: '', to: '' };
    void this.store.load(this.asked);
  }

  protected readonly linesOf = (account: string) => {
    const { from, to } = this.dates();
    return { account, from, to, since: from, asOf: to, back: 'cash-months' };
  };

  protected show(event: Event, from: string, to: string): void {
    event.preventDefault();
    if (!from || !to) return;
    if (from === this.asked.from && to === this.asked.to) void this.store.load(this.asked);
    else void this.#router.navigate([], { queryParams: { from, to } });
  }

  protected print(): void {
    window.print();
  }
}
