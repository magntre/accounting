import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../notice.component.ts';
import { API, SESSION } from '../services.ts';
import { profitView } from './profit-view.ts';
import { ReportStore } from './report-state.ts';
import { periodAsked, reportProblem, today } from './report-texts.ts';
import { profitAndLoss, profitExport, type ProfitAsked } from './reports-api.ts';

@Component({
  selector: 'app-profit',
  imports: [NoticeComponent, RouterLink],
  template: `
    @let now = store.state();
    <h1 tabindex="-1">Profit and loss</h1>
    <form class="no-print" (submit)="show($event, start.value, end.value, earlier.checked)">
      <label>
        From
        <input #start type="date" required [value]="asked.from" />
      </label>
      <label>
        To
        <input #end type="date" required [value]="asked.to" />
      </label>
      <label class="check">
        <input #earlier type="checkbox" [checked]="asked.compare" />
        Compare with a year earlier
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
          @if (now.error.requestId) {
            Reference: {{ now.error.requestId }}
          }
        </app-notice>
        <p><button type="button" (click)="store.load(asked)">Try again</button></p>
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
        @if (view.empty) {
          <p>No income or expenses are booked in these days.</p>
        }
        @if (view.rows.length) {
          <table class="rows statement" [class.compared]="view.compared" role="table">
            <caption class="muted">{{ view.caption }}</caption>
            <thead>
              <tr role="row">
                <th scope="col" role="columnheader" class="details">Account</th>
                <th scope="col" role="columnheader" class="amount">{{ view.compared ? 'This period' : 'Amount' }}</th>
                @if (view.compared) {
                  <th scope="col" role="columnheader" class="amount">A year earlier</th>
                  <th scope="col" role="columnheader" class="amount">Change</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of view.rows; track $index) {
                <tr role="row" [class]="'row-' + row.kind">
                  <td role="cell" class="details">
                    @if (row.code) {
                      <a routerLink="/reports/account-lines" [queryParams]="linesOf(row.code)">{{ row.name }}</a>
                    } @else {
                      {{ row.name }}
                    }
                  </td>
                  <td role="cell" class="amount">{{ row.amount }}</td>
                  @if (view.compared) {
                    <td role="cell" class="amount">{{ row.earlier }}</td>
                    <td role="cell" class="amount">{{ row.change }}</td>
                  }
                </tr>
              }
            </tbody>
          </table>
        }
        @if (view.unconverted.length) {
          <h2>Not in these totals: other currencies</h2>
          <ul>
            @for (other of view.unconverted; track other.code + other.yearEarlier) {
              <li>{{ other.name }}: {{ other.balance }}</li>
            }
          </ul>
        }
        <p class="no-print"><a [href]="file(asked)" download>Download CSV</a></p>
      }
    }
  `,
  styleUrl: './reports.css',
  styles: `
    h2 {
      margin: 0;
      font-size: var(--body);
      font-weight: var(--strong);
    }
    .check {
      flex-direction: row;
      align-items: center;
      align-self: end;
      gap: var(--s2);
    }
    .row-section,
    .row-total,
    .row-result {
      font-weight: var(--strong);
    }
    .row-line .details,
    .row-account .details {
      font-weight: 400;
    }
    .row-account .details {
      padding-inline-start: var(--s6);
    }
    @media screen and (max-width: 700px) {
      .statement tr > .details {
        flex: 1 1 0;
      }
      .statement tr > .amount {
        flex: 0 0 auto;
        padding-top: var(--s2);
      }
      .statement.compared tr > .details {
        flex-basis: 100%;
      }
      .statement.compared tr > .amount {
        flex: 1 0 33%;
        padding-top: 0;
      }
    }
  `,
})
export class ProfitComponent implements OnChanges {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly compare = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((asked: ProfitAsked) => profitAndLoss(this.#api, asked));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? profitView(now.report, this.asked.compare) : undefined;
  });
  protected readonly problem = reportProblem;
  protected readonly file = profitExport;
  protected asked: ProfitAsked = { from: '', to: '', compare: false };

  ngOnChanges(): void {
    const now = this.#session.state();
    const fallback = today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    this.asked = { ...periodAsked(this.from(), this.to(), fallback), compare: this.compare() === 'true' };
    void this.store.load(this.asked);
  }

  protected linesOf(account: string) {
    const { from, to, compare } = this.asked;
    return { account, from, to, since: from, asOf: to, compare: compare ? 'true' : null };
  }

  protected show(event: Event, from: string, to: string, compare: boolean): void {
    event.preventDefault();
    if (!from || !to) return;
    if (from === this.asked.from && to === this.asked.to && compare === this.asked.compare) void this.store.load(this.asked);
    else void this.#router.navigate([], { queryParams: { from, to, compare: compare ? 'true' : null } });
  }
}
