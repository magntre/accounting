import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { journalSession } from '../journals/session.ts';
import { API, SESSION } from '../services.ts';
import { AccountLinesStore } from './account-lines-state.ts';
import { accountLinesView } from './account-lines-view.ts';
import { periodAsked, reportProblem, today, worthRetrying } from './report-texts.ts';
import { accountLinesExport, type LinesAsked } from './reports-api.ts';
import { DownloadComponent } from './download.component.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-account-lines',
  imports: [DownloadComponent, BusinessNameComponent, NoticeComponent, RouterLink, PageComponent],
  template: `
    @let now = store.state();
    <app-page heading="Account lines">
      <app-business-name />
      <span back>
        @if (back() === 'compare') {
          <a routerLink="/reports/compare"><span aria-hidden="true">‹</span> Compare with old system</a>
        } @else if (back() === 'balance-sheet') {
          <a routerLink="/reports/balance-sheet" [queryParams]="{ date: asOf() ?? to(), compare: compare() }"><span aria-hidden="true">‹</span> Balance sheet</a>
        } @else if (back() === 'year-end') {
          <a routerLink="/reports/year-end" [queryParams]="{ to: asOf() ?? to() }"><span aria-hidden="true">‹</span> Year-end figures</a>
        } @else if (back() === 'owed-by-age') {
          <a routerLink="/reports/owed-by-age" [queryParams]="{ date: asOf() ?? to() }"><span aria-hidden="true">‹</span> Owed by age</a>
        } @else if (back() === 'bank-reconciliation') {
          <a routerLink="/reports/bank-reconciliation" [queryParams]="{ account: bank(), date: asOf() ?? to(), statement: statement() }"><span aria-hidden="true">‹</span> Bank reconciliation</a>
        } @else if (back() === 'cash-months') {
          <a routerLink="/reports/cash-months" [queryParams]="{ from: since(), to: asOf() ?? to() }"><span aria-hidden="true">‹</span> Cash in and out</a>
        } @else if (since()) {
          <a routerLink="/reports/profit" [queryParams]="{ from: since(), to: asOf() ?? to(), compare: compare() }"><span aria-hidden="true">‹</span> Profit and loss</a>
        } @else {
          <a routerLink="/reports/trial-balance" [queryParams]="{ date: asOf() ?? to() }"><span aria-hidden="true">‹</span> Trial balance</a>
        }
      </span>
      @if (account()) {
        <form bar class="bar no-print" (submit)="show($event, start.value, end.value)">
          <label>
            From
            <input #start type="date" required [value]="asked.from" />
          </label>
          <label>
            To
            <input #end type="date" required [value]="asked.to" />
          </label>
          <button type="submit">Show</button>
        </form>
      }
      @if (!account()) {
        <p>Choose an account in a report to see its lines.</p>
      } @else {
        @switch (now.kind) {
          @case ('loading') {
            <p class="muted" role="status">Reading the lines…</p>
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
            <h2>{{ view.account }}</h2>
            <p>{{ view.title }}</p>
            @if (view.changed) {
              <p>{{ view.changed }}</p>
            }
            @if (view.unsummed) {
              <p>{{ view.unsummed }}</p>
            }
            @if (view.refused) {
              <app-notice wrong>{{ view.refused }}</app-notice>
            }
            @if (view.waiting) {
              <p>{{ view.waiting }}</p>
            }
            @if (view.closed) {
              <p>{{ view.closed }}</p>
            }
            @if (view.empty) {
              <p>Nothing is booked on this account in these days.</p>
            }
            <table class="rows" role="table">
              <caption class="muted">{{ view.caption }}</caption>
              <thead>
                <tr role="row">
                  <th scope="col" role="columnheader" class="day">Date</th>
                  <th scope="col" role="columnheader" class="details">What</th>
                  <th scope="col" role="columnheader" class="amount">Debit</th>
                  <th scope="col" role="columnheader" class="amount">Credit</th>
                </tr>
              </thead>
              <tbody>
                @for (held of view.before; track $index) {
                  <tr role="row">
                    <th scope="row" role="rowheader" colspan="2" class="balance">{{ held.label }}</th>
                    <td role="cell" class="amount">{{ held.debit }}</td>
                    <td role="cell" class="amount">{{ held.credit }}</td>
                  </tr>
                }
                @for (row of view.rows; track $index) {
                  <tr role="row">
                    <td role="cell" class="day">{{ row.date }}</td>
                    <td role="cell" class="details">
                      @if (row.payRun) {
                        <a [routerLink]="['/purchases/pay-runs', row.payRun]">{{ row.what }}</a>
                      } @else {
                        {{ row.what }}
                      }
                      @if (row.documents) {
                        <div class="muted">{{ row.documents }}</div>
                      }
                    </td>
                    <td role="cell" class="amount">{{ row.debit }}</td>
                    <td role="cell" class="amount">{{ row.credit }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                @for (held of view.atEnd; track $index) {
                  <tr role="row">
                    <th scope="row" role="rowheader" colspan="2" class="balance">{{ held.label }}</th>
                    <td role="cell" class="amount">{{ held.debit }}</td>
                    <td role="cell" class="amount">{{ held.credit }}</td>
                  </tr>
                }
              </tfoot>
            </table>
            @if (now.more !== 'idle' && now.more !== 'loading') {
              <app-notice wrong>
                {{ problem(now.more) }}
                @if (now.more.requestId) {
                  Reference: {{ now.more.requestId }}
                }
              </app-notice>
            }
            <p class="actions no-print">
              @if (now.page.next !== null) {
                <button type="button" [disabled]="now.more === 'loading'" (click)="store.more()">Show more lines</button>
              }
              <app-download [href]="file(asked)" name="account-lines.csv" label="Download CSV" />
            </p>
          }
        }
      }
    </app-page>
  `,
  styleUrl: './reports.css',
  styles: `
    :host {
      --day: 7rem;
    }
    .details div {
      font-weight: 400;
      overflow-wrap: anywhere;
    }
    @media screen and (max-width: 700px) {
      tr > .balance {
        flex: 0 0 100%;
      }
    }
    h2 {
      margin: 0;
      font-size: var(--body);
      font-weight: var(--strong);
    }
  `,
})
export class AccountLinesComponent implements OnChanges {
  readonly account = input<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly asOf = input<string>();
  readonly since = input<string>();
  readonly compare = input<string>();
  readonly back = input<string>();
  readonly bank = input<string>();
  readonly statement = input<string>();
  protected readonly store = new AccountLinesStore(inject(API));
  readonly #may = journalSession().may;
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? accountLinesView(now.page, this.#may('payroll.runs.read')) : undefined;
  });
  protected readonly problem = reportProblem;
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = accountLinesExport;
  protected asked: LinesAsked = { code: '', from: '', to: '' };
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);

  ngOnChanges(): void {
    const code = this.account();
    if (!code) return;
    const now = this.#session.state();
    const fallback = today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    this.asked = { code, ...periodAsked(this.from(), this.to(), fallback) };
    void this.store.load(this.asked);
  }

  protected show(event: Event, from: string, to: string): void {
    event.preventDefault();
    if (!from || !to) return;
    if (from === this.asked.from && to === this.asked.to) void this.store.load(this.asked);
    else void this.#router.navigate([], { queryParams: { account: this.asked.code, from, to, asOf: this.asOf() ?? this.to(), since: this.since(), compare: this.compare(), back: this.back(), bank: this.bank(), statement: this.statement() } });
  }
}
