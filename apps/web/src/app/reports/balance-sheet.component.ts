import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { RateLinkComponent } from '../rates/rate-link.component.ts';
import { balanceSheetView } from './balance-sheet-view.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, reportProblem, today, worthRetrying } from './report-texts.ts';
import { balanceSheet, balanceSheetExport, type SheetAsked } from './reports-api.ts';
import { StatementComponent } from './statement.component.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-balance-sheet',
  imports: [RouterLink, BusinessNameComponent, NoticeComponent, StatementComponent, PageComponent, RateLinkComponent],
  template: `
    @let now = store.state();
    <app-page heading="Balance sheet">
      <app-business-name />
      <form bar class="bar no-print" (submit)="show($event, day.value, earlier.checked)">
        <label>
          At
          <input #day type="date" required [value]="asked.date" />
        </label>
        <label class="check">
          <input #earlier type="checkbox" [checked]="asked.compare" />
          Compare with the last balance date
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
            <p>Nothing is booked up to this day.</p>
          }
          @if (view.rows.length) {
            <app-statement [rows]="view.rows" [caption]="view.caption" [compared]="view.compared" [headings]="view.headings" [lines]="linesOf" />
          }
          @if (view.converted.length) {
            <h2>Other currencies, converted at the closing rate</h2>
            <ul>
              @for (other of view.converted; track other.code + other.yearEarlier) {
                <li>{{ other.name }}: {{ other.balance }}, in the totals as {{ other.worth }}, at {{ other.rate }}</li>
              }
            </ul>
          }
          @if (view.unconverted.length) {
            <h2>Not in these totals: other currencies</h2>
            <p>{{ view.rateMissing }}</p>
            <app-rate-link />
            <p>What they were worth in {{ home() }} when booked is in the totals, under the exchange clearing account.</p>
            <ul>
              @for (other of view.unconverted; track other.code + other.yearEarlier) {
                <li>{{ other.name }}: {{ other.balance }}</li>
              }
            </ul>
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
            <a [href]="file(asked)" download>Download CSV</a>
          </p>
        }
      }
    </app-page>
  `,
  styleUrls: ['./reports.css', './statement-page.css'],
})
export class BalanceSheetComponent implements OnChanges {
  readonly date = input<string>();
  readonly compare = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((asked: SheetAsked) => balanceSheet(this.#api, asked));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? balanceSheetView(now.report, this.asked.compare) : undefined;
  });
  protected readonly home = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.currency : '';
  });
  protected readonly problem = reportProblem;
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = balanceSheetExport;
  protected asked: SheetAsked = { date: '', compare: false };

  ngOnChanges(): void {
    const now = this.#session.state();
    const fallback = today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    this.asked = { date: dayAsked(this.date()) ?? fallback, compare: this.compare() === 'true' };
    void this.store.load(this.asked);
  }

  protected readonly linesOf = (account: string) => {
    const { date, compare } = this.asked;
    return { account, to: date, asOf: date, back: 'balance-sheet', compare: compare ? 'true' : null };
  };

  protected show(event: Event, date: string, compare: boolean): void {
    event.preventDefault();
    if (!date) return;
    if (date === this.asked.date && compare === this.asked.compare) void this.store.load(this.asked);
    else void this.#router.navigate([], { queryParams: { date, compare: compare ? 'true' : null } });
  }

  protected print(): void {
    window.print();
  }
}
