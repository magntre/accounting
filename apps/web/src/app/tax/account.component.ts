import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API, SESSION } from '../services.ts';
import { BusinessNameComponent } from '../reports/business-name.component.ts';
import { ReportStore } from '../reports/report-state.ts';
import { dayAsked, today, worthRetrying } from '../reports/report-texts.ts';
import { taxAccountCheck } from './account-api.ts';
import { accountCheckProblem, accountCheckView } from './account-view.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { UnpaidListComponent } from './unpaid-list.component.ts';

@Component({
  selector: 'app-tax-account',
  imports: [RouterLink, BusinessNameComponent, NoticeComponent, PageComponent, ChartLinkComponent, UnpaidListComponent],
  template: `
    @let now = store.state();
    <app-page heading="GST account check">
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
            <app-chart-link [said]="problem(now.error)" />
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
          <p>{{ view.title }} {{ view.standing }}</p>
          @for (warning of view.warnings; track warning) {
            <app-notice wrong>{{ warning }}</app-notice>
          }
          @if (view.waiting) {
            <p>{{ view.waiting }}</p>
          }
          <table class="rows sums" role="table">
            <caption class="muted">{{ view.account }}, in {{ view.currency }}. A minus amount has been paid or is due back.</caption>
            <tbody>
              @for (part of view.parts; track part.label) {
                <tr role="row">
                  <th scope="row" role="rowheader" class="details">{{ part.label }}</th>
                  <td role="cell" class="amount">{{ part.amount }}</td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr role="row">
                <th scope="row" role="rowheader" class="details">Balance of the account</th>
                <td role="cell" class="amount">{{ view.balance }}</td>
              </tr>
            </tfoot>
          </table>
          @if (view.returns.length) {
            <h2>Recorded returns</h2>
            <table class="rows sums" role="table" aria-label="Recorded returns">
              <thead>
                <tr role="row">
                  <th scope="col" role="columnheader" class="details">Period</th>
                  <th scope="col" role="columnheader" class="amount">To pay</th>
                </tr>
              </thead>
              <tbody>
                @for (row of view.returns; track row.key) {
                  <tr role="row">
                    <td role="cell" class="details">
                      {{ row.period }}
                      @if (row.amendment) {
                        <span class="muted paid">{{ row.amendment }}</span>
                      }
                      <span class="muted paid">
                        @if (row.bankLine) {
                          <a routerLink="/bank/lines" [queryParams]="row.bankLine">{{ row.paid }}</a>
                        } @else {
                          {{ row.paid }}
                        }
                      </span>
                    </td>
                    <td role="cell" class="amount">{{ row.toPay }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @if (view.movements.length) {
            <h2>Payments, refunds and other differences</h2>
            <table class="rows moves" role="table" aria-label="Payments, refunds and other differences">
              <thead>
                <tr role="row">
                  <th scope="col" role="columnheader" class="day">Date</th>
                  <th scope="col" role="columnheader" class="details">Description</th>
                  <th scope="col" role="columnheader" class="amount">Amount</th>
                </tr>
              </thead>
              <tbody>
                @for (row of view.movements; track row.key) {
                  <tr role="row">
                    <td role="cell" class="day">{{ row.date }}</td>
                    <td role="cell" class="details">
                      @if (row.bankLine) {
                        <a routerLink="/bank/lines" [queryParams]="row.bankLine">{{ row.description }}</a>
                      } @else {
                        {{ row.description }}
                      }
                    </td>
                    <td role="cell" class="amount">{{ row.amount }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @if (view.others.length) {
            <h2>Not from these books</h2>
            <p>Something else put these lines in the ledger. Ask the person who runs the server what they are.</p>
            <table class="rows moves" role="table" aria-label="Not from these books">
              <thead>
                <tr role="row">
                  <th scope="col" role="columnheader" class="day">Date</th>
                  <th scope="col" role="columnheader" class="details">System reference</th>
                  <th scope="col" role="columnheader" class="amount">Amount</th>
                </tr>
              </thead>
              <tbody>
                @for (row of view.others; track row.key) {
                  <tr role="row">
                    <td role="cell" class="day">{{ row.date }}</td>
                    <td role="cell" class="details">{{ row.name }}</td>
                    <td role="cell" class="amount">{{ row.amount }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @if (view.pending; as pending) {
            <h2>GST on unpaid invoices and bills</h2>
            <p>{{ pending.held }} {{ pending.note }}</p>
            @if (pending.rows.length) {
              <app-unpaid-list [rows]="pending.rows" />
              @if (pending.more) {
                <p class="muted">{{ pending.more }}</p>
              }
            }
          }
          @if (view.closed.length) {
            <h2>Rounding from credit notes</h2>
            <p>Counted above with the GST of what was coded, invoiced and billed. No return changes for these.</p>
            <ul>
              @for (row of view.closed; track row.key) {
                <li><a [routerLink]="row.link" queryParamsHandling="preserve">{{ row.name }}</a>, {{ row.said }}</li>
              }
            </ul>
          }
          @if (view.later; as later) {
            <h2>Booked after the books were closed</h2>
            <p>Dated on or before this day and booked after it: {{ later.totals }} in all.</p>
            <ul>
              @for (entry of later.entries; track entry.key) {
                <li>{{ entry.date }}, booked {{ entry.bookedOn }}: {{ entry.amount }}</li>
              }
            </ul>
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
          </p>
        }
      }
    </app-page>
  `,
  styleUrls: ['../reports/reports.css', './account.css'],
})
export class TaxAccountComponent implements OnChanges {
  protected readonly worthRetrying = worthRetrying;
  readonly date = input<string>();
  readonly #api = inject(API);
  protected readonly store = new ReportStore((date: string) => taxAccountCheck(this.#api, date));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? accountCheckView(now.report) : undefined;
  });
  protected readonly problem = accountCheckProblem;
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
