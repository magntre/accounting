import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../notice.component.ts';
import { API, SESSION } from '../services.ts';
import { reportProblem, today } from './report-texts.ts';
import { trialBalanceExport } from './reports-api.ts';
import { TrialBalanceStore } from './trial-balance-state.ts';
import { trialBalanceView } from './trial-balance-view.ts';

@Component({
  selector: 'app-trial-balance',
  imports: [NoticeComponent, RouterLink],
  template: `
    @let now = store.state();
    <h1 tabindex="-1">Trial balance</h1>
    <form class="no-print" (submit)="show($event, date.value)">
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
        @if (view.waiting) {
          <p>{{ view.waiting }}</p>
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
                      <a routerLink="/reports/account-lines" [queryParams]="{ account: row.code, to: now.report.date }">{{ row.name }}</a>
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
  `,
  styleUrl: './reports.css',
})
export class TrialBalanceComponent {
  protected readonly store = new TrialBalanceStore(inject(API));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? trialBalanceView(now.report) : undefined;
  });
  protected readonly problem = reportProblem;
  protected readonly file = trialBalanceExport;
  protected asked: string;

  constructor() {
    const now = inject(SESSION).state();
    this.asked = today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    void this.store.load(this.asked);
  }

  protected show(event: Event, date: string): void {
    event.preventDefault();
    if (!date) return;
    this.asked = date;
    void this.store.load(date);
  }

  protected print(): void {
    window.print();
  }
}
