import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import type { ApiError } from '../api.ts';
import { API, SESSION } from '../services.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { partyTotalsView } from './party-totals-view.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, periodAsked, reportProblem, today, worthRetrying } from './report-texts.ts';
import { partyTotals, partyTotalsExport, type PartyTotalsAsked } from './reports-api.ts';

@Component({
  selector: 'app-party-totals',
  imports: [BusinessNameComponent, NoticeComponent, PageComponent],
  template: `
    @let now = store.state();
    @let period = dates();
    <app-page heading="Sales and spending by name">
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
          @for (side of view.sides; track side.key) {
            <h2>{{ side.heading }}</h2>
            @if (side.empty) {
              <p>{{ side.empty }}</p>
            } @else {
              <table class="rows" role="table">
                <caption class="hidden">{{ side.heading }}, for the period and the year to date</caption>
                <thead>
                  <tr role="row">
                    <th scope="col" role="columnheader" class="details">{{ side.who }}</th>
                    <th scope="col" role="columnheader" class="amount">This period</th>
                    <th scope="col" role="columnheader" class="amount">Year to date</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of side.rows; track $index) {
                    <tr role="row">
                      <td role="cell" class="details">{{ row.name }}</td>
                      <td role="cell" class="amount"><span class="said">This period </span>{{ row.period }}</td>
                      <td role="cell" class="amount"><span class="said">Year to date </span>{{ row.year }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr role="row">
                    <th scope="row" role="rowheader">Total</th>
                    <td role="cell" class="amount"><span class="said">This period </span>{{ side.total.period }}</td>
                    <td role="cell" class="amount"><span class="said">Year to date </span>{{ side.total.year }}</td>
                  </tr>
                </tfoot>
              </table>
            }
          }
          @if (view.unnamed) {
            <p class="muted">{{ view.unnamed }}</p>
          }
          @if (view.unconverted) {
            <p>{{ view.unconverted }}</p>
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
            <a [href]="file(period)" download>Download CSV</a>
          </p>
        }
      }
    </app-page>
  `,
  styleUrls: ['./reports.css', './statement-page.css'],
  styles: `
    .rows .details {
      width: auto;
      overflow-wrap: anywhere;
    }
    th.amount {
      width: 10rem;
    }
    .hidden,
    .said {
      position: absolute;
      clip-path: inset(50%);
    }
    @media screen and (max-width: 700px) {
      table {
        display: block;
      }
      tr > .details {
        flex-basis: 100%;
      }
      thead {
        position: absolute;
        clip-path: inset(50%);
      }
      .said {
        position: static;
        clip-path: none;
        font-size: var(--label);
        color: var(--ink-2);
      }
      tr > .amount {
        flex: 1;
        text-align: right;
      }
    }
  `,
})
export class PartyTotalsComponent implements OnChanges {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((asked: PartyTotalsAsked) => partyTotals(this.#api, asked));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? partyTotalsView(now.report) : undefined;
  });
  protected readonly dates = computed((): PartyTotalsAsked => {
    const now = this.store.state();
    return now.kind === 'ready' ? { from: now.report.from, to: now.report.to } : this.asked;
  });
  protected readonly problem = (error: ApiError) =>
    error.details.some(({ code }) => code === 'too_large') ? 'There are too many entries to add up at once. Choose a shorter period.' : reportProblem(error, this.asked.from !== '');
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = partyTotalsExport;
  protected asked: PartyTotalsAsked = { from: '', to: '' };

  ngOnChanges(): void {
    const now = this.#session.state();
    const fallback = today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    const given = dayAsked(this.from()) || dayAsked(this.to());
    this.asked = given ? periodAsked(this.from(), this.to(), fallback) : { from: '', to: '' };
    void this.store.load(this.asked);
  }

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
