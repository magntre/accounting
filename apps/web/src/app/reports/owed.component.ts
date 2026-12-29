import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { owedView } from './owed-view.ts';
import { OwedTableComponent } from './owed-table.component.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, reportProblem, today, worthRetrying } from './report-texts.ts';
import { owed, owedExport } from './reports-api.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-owed',
  imports: [RouterLink, BusinessNameComponent, NoticeComponent, PageComponent, OwedTableComponent],
  template: `
    @let now = store.state();
    <app-page heading="Owed by age">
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
          @for (side of view.sides; track side.key) {
            <h2>{{ side.heading }}</h2>
            @if (side.nothing) {
              <p>{{ side.nothing }}</p>
            }
            @for (line of side.notCounted; track line.id) {
              <app-notice wrong>{{ line.said }}</app-notice>
            }
            @for (table of side.tables; track table.currency) {
              @if (table.unbooked) {
                <app-notice wrong>{{ table.unbooked }}</app-notice>
              }
              <app-owed-table [table]="table" [statementAt]="side.key === 'receivable' ? now.report.date : ''" />
              @if (table.matches) {
                <p class="muted">{{ table.matches }}</p>
              }
              @if (table.differs) {
                <app-notice>
                  {{ table.differs }}
                  @if (table.account) {
                    <a routerLink="/reports/account-lines" [queryParams]="{ account: table.account, to: now.report.date, asOf: now.report.date, back: 'owed-by-age' }">See the entries of account {{ table.account }}</a>
                  }
                </app-notice>
              }
              @if (table.unchecked) {
                <p class="muted">{{ table.unchecked }}</p>
              }
            }
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
            <a [href]="file(now.report.date)" download>Download CSV</a>
          </p>
        }
      }
    </app-page>
  `,
  styleUrls: ['./reports.css', './owed.css'],
})
export class OwedComponent implements OnChanges {
  readonly date = input<string>();
  readonly #api = inject(API);
  protected readonly store = new ReportStore((date: string) => owed(this.#api, date));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? owedView(now.report) : undefined;
  });
  protected readonly problem = reportProblem;
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = owedExport;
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
