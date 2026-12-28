import { Component, computed, inject, input, signal, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API, SESSION } from '../services.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, today, worthRetrying } from './report-texts.ts';
import { yearEndExport, yearEndReport } from './reports-api.ts';
import { YearEndFinalComponent } from './year-end-final.component.ts';
import { keptView } from './year-end-kept-view.ts';
import { YearEndTypedComponent } from './year-end-typed.component.ts';
import { yearEndProblem, yearEndView } from './year-end-view.ts';

@Component({
  selector: 'app-year-end',
  imports: [BusinessNameComponent, NoticeComponent, PageComponent, RouterLink, YearEndFinalComponent, YearEndTypedComponent],
  template: `
    @let now = store.state();
    <app-page heading="Year-end figures">
      <app-business-name />
      <form bar class="bar no-print" (submit)="show($event, day.value)">
        <label>
          Year ending
          <input #day type="date" required [value]="asked || shown()?.to || ''" />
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
          <p>Nothing is booked, no tax is worked out and nothing is sent to Inland Revenue.</p>
          @if (view.unchosen) {
            <app-notice wrong>{{ view.unchosen }} <a class="no-print" routerLink="/settings/report-lines">Choose report lines</a></app-notice>
          }
          @for (warning of view.warnings; track warning) {
            <app-notice wrong>{{ warning }}</app-notice>
          }
          @if (view.empty) {
            <app-notice>{{ view.empty }}</app-notice>
          }
          @for (note of view.notes; track note) {
            <p>{{ note }}</p>
          }
          @if (view.look.length) {
            <h2>Look at these first</h2>
            <ul>
              @for (item of view.look; track item.key) {
                <li>
                  @if (item.code) {
                    <a routerLink="/reports/account-lines" [queryParams]="linesOf(item.code, view.from, view.to)">{{ item.name }}</a>:
                  }
                  {{ item.text }}
                </li>
              }
            </ul>
          }
          <table class="rows" role="table">
            <caption class="muted">{{ view.form }}</caption>
            <thead>
              <tr role="row">
                <th scope="col" role="columnheader" class="day">Box</th>
                <th scope="col" role="columnheader" class="details">Name</th>
                <th scope="col" role="columnheader" class="amount">Amount</th>
              </tr>
            </thead>
            <tbody>
              @for (row of view.boxes; track row.box) {
                <tr role="row">
                  <th scope="row" role="rowheader" class="day">{{ row.box }}</th>
                  <td role="cell" class="details">
                    {{ row.name }}
                    @if (row.typed && row.filled) {
                      <span class="muted">(typed)</span>&ngsp;
                    }
                    @if (row.accounts.length) {
                      <button type="button" class="quiet no-print" [attr.aria-expanded]="open().has(row.box)" [attr.aria-label]="(open().has(row.box) ? 'Hide ' : '') + (row.typed ? 'lines' : 'accounts') + ' behind box ' + row.box" (click)="toggle(row.box)">
                        {{ open().has(row.box) ? (row.typed ? 'Hide lines' : 'Hide accounts') : row.typed ? 'Lines' : 'Accounts' }}
                      </button>
                    }
                  </td>
                  <td role="cell" class="amount" [class.muted]="!row.filled">{{ row.amount }}</td>
                </tr>
                @if (open().has(row.box)) {
                  @for (account of row.accounts; track $index) {
                    <tr role="row" class="muted">
                      <td role="cell" class="day"></td>
                      <td role="cell" class="details">
                        @if (account.code) {
                          <a routerLink="/reports/account-lines" [queryParams]="linesOf(account.code, view.from, view.to)">{{ account.name }}</a>
                        } @else {
                          {{ account.name }}
                        }
                      </td>
                      <td role="cell" class="amount">{{ account.amount }}</td>
                    </tr>
                  }
                }
              }
            </tbody>
          </table>
          <app-year-end-typed [typed]="view.typed" (changed)="store.load(asked)" />
          <app-year-end-final [kept]="view.kept" [linesOf]="view.linesOf" (changed)="store.load(asked)" />
          @if (view.foreign.length) {
            <h2>Other currencies at the end of the year</h2>
            <p>The boxes hold them as booked. The balance sheet shows them at the closing rate, so the two can differ: the difference stands there as Unrealised exchange difference.</p>
            <ul>
              @for (held of view.foreign; track held.key) {
                <li>{{ held.name }}: {{ held.balance }}, booked at {{ held.carried }}, worth {{ held.value }} at the closing rate</li>
              }
            </ul>
          }
          @if (view.unconverted.length) {
            <h2>Not in the boxes: other currencies</h2>
            <ul>
              @for (other of view.unconverted; track other.code + other.yearEarlier) {
                <li>{{ other.name }}: {{ other.balance }}</li>
              }
            </ul>
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
            <a [href]="file(view.to)" download>Download CSV</a>
          </p>
        }
      }
    </app-page>
  `,
  styleUrls: ['./reports.css', './statement-page.css', './year-end.css'],
})
export class YearEndComponent implements OnChanges {
  readonly to = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((to: string) => yearEndReport(this.#api, to));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    const session = this.#session.state();
    const zone = session.kind === 'signed-in' ? session.session.timeZone : 'UTC';
    const day = today(zone);
    if (now.kind !== 'ready') return undefined;
    const { from, to } = now.report;
    return { ...yearEndView(now.report, day), from, to, kept: keptView(now.report, zone, day), linesOf: (account: string) => this.linesOf(account, from, to) };
  });
  protected readonly open = signal<ReadonlySet<string>>(new Set());
  protected readonly problem = yearEndProblem;
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = yearEndExport;
  protected asked = '';

  ngOnChanges(): void {
    this.asked = dayAsked(this.to()) ?? '';
    this.open.set(new Set());
    void this.store.load(this.asked);
  }

  protected linesOf(account: string, from: string, to: string) {
    return { account, from, to, asOf: to, back: 'year-end' };
  }

  protected toggle(box: string): void {
    const open = new Set(this.open());
    if (!open.delete(box)) open.add(box);
    this.open.set(open);
  }

  protected show(event: Event, to: string): void {
    event.preventDefault();
    if (!to) return;
    if (to === this.asked) void this.store.load(to);
    else void this.#router.navigate([], { queryParams: { to } });
  }

  protected print(): void {
    window.print();
  }
}
