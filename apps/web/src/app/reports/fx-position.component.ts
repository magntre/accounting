import { Component, computed, inject, input, signal, type OnChanges } from '@angular/core';
import { Router } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API, SESSION } from '../services.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { fxPositionView } from './fx-position-view.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, positionProblem, today, worthRetrying } from './report-texts.ts';
import { fxPosition, fxPositionExport } from './reports-api.ts';
import { unrated } from '../rates/rates-texts.ts';
import { RateLinkComponent } from '../rates/rate-link.component.ts';

@Component({
  selector: 'app-fx-position',
  imports: [BusinessNameComponent, NoticeComponent, PageComponent, RateLinkComponent],
  template: `
    @let now = store.state();
    <app-page heading="Currency position">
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
          @if (unrated(now.error.details); as missing) {
            <app-rate-link [currencies]="missing" [date]="asked" />
          }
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
          @if (view.groups.length) {
            <table class="rows position" role="table">
              <caption class="muted">What is held and owed in other currencies, against {{ view.home }}</caption>
              <thead>
                <tr role="row">
                  <th scope="col" role="columnheader" class="details">Account</th>
                  <th scope="col" role="columnheader" class="amount">Balance</th>
                  <th scope="col" role="columnheader" class="amount">Booked at, {{ view.home }}</th>
                  <th scope="col" role="columnheader">Rate</th>
                  <th scope="col" role="columnheader" class="amount">Worth, {{ view.home }}</th>
                  <th scope="col" role="columnheader" class="amount">Gain or loss, {{ view.home }}</th>
                </tr>
              </thead>
              @for (group of view.groups; track group.kind) {
                <tbody>
                  <tr role="row">
                    <th scope="rowgroup" role="rowheader" class="details group" colspan="6">{{ group.heading }}</th>
                  </tr>
                  @for (row of group.rows; track row.key) {
                    <tr role="row">
                      <td role="cell" class="details">{{ row.name }}</td>
                      <td role="cell" class="amount" data-label="Balance">{{ row.balance }}</td>
                      <td role="cell" class="amount" [attr.data-label]="'Booked at, ' + view.home">{{ row.carried }}</td>
                      <td role="cell" class="rate" data-label="Rate">{{ row.rate }} <span class="muted">{{ row.from }}</span></td>
                      <td role="cell" class="amount" [attr.data-label]="'Worth, ' + view.home">{{ row.value }}</td>
                      <td role="cell" class="amount" data-label="Gain or loss">{{ row.difference }}</td>
                    </tr>
                  }
                </tbody>
              }
            </table>
            <p>{{ view.total }}</p>
          } @else {
            <p>Nothing is held or owed in another currency at this day.</p>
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
  styles: `
    .group {
      text-align: left;
      font-weight: var(--strong);
    }
    td .muted {
      display: block;
    }
    @media screen and (min-width: 1000px) {
      .position .rate {
        white-space: nowrap;
      }
    }
    @media screen and (max-width: 700px) {
      .position,
      .position caption {
        display: block;
      }
      .position thead {
        display: none;
      }
      .position tr > * {
        flex: 0 0 50%;
        text-align: left;
      }
      .position tr > .details {
        flex-basis: 100%;
      }
      .position td[data-label]::before {
        content: attr(data-label);
        display: block;
        font-size: var(--label);
        color: var(--ink-2);
      }
    }
  `,
})
export class FxPositionComponent implements OnChanges {
  readonly date = input<string>();
  protected readonly unrated = unrated;
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((date: string) => fxPosition(this.#api, date));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? fxPositionView(now.report, this.#decimals()) : undefined;
  });
  protected readonly problem = positionProblem;
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = fxPositionExport;
  protected asked = '';
  readonly #decimals = signal(2);

  ngOnChanges(): void {
    const now = this.#session.state();
    if (now.kind === 'signed-in') this.#decimals.set(now.session.decimals);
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
