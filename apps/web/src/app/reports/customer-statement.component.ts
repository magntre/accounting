import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API, SESSION } from '../services.ts';
import { customerStatementView } from './customer-statement-view.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, reportProblem, today, worthRetrying } from './report-texts.ts';
import { owed } from './reports-api.ts';

@Component({
  selector: 'app-customer-statement',
  imports: [RouterLink, NoticeComponent, PageComponent],
  template: `
    @let now = store.state();
    <app-page heading="Statement">
      <p class="no-print"><a routerLink="/reports/owed-by-age" [queryParams]="{ date: asked }"><span aria-hidden="true">‹</span> Owed by age</a></p>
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
          @if (business()) {
            <p>From {{ business() }}</p>
          }
          <p>To {{ view.customer }}</p>
          <p>{{ view.day }}<span class="no-print">. {{ view.standing }}</span></p>
          @if (view.reasons.length) {
            <app-notice wrong>
              No statement is made until this is sorted out:
              @for (reason of view.reasons; track $index) {
                <span class="reason">{{ reason }}</span>
              }
            </app-notice>
          }
          @if (view.nothing) {
            <p class="no-print">{{ view.nothing }}</p>
          }
          @for (table of view.tables; track table.currency) {
            <table class="rows" role="table">
              <caption class="muted">{{ table.caption }}</caption>
              <thead>
                <tr role="row">
                  <th scope="col" role="columnheader" class="details">Invoice</th>
                  <th scope="col" role="columnheader" class="amount">Owing</th>
                </tr>
              </thead>
              <tbody>
                @for (row of table.rows; track row.id) {
                  <tr role="row">
                    <td role="cell" class="details">
                      {{ row.number }}
                      <span class="muted">{{ row.dated }}{{ row.due ? ', due ' + row.due : '' }}</span>
                      @if (row.part) {
                        <span class="muted">{{ row.part }}</span>
                      }
                      @if (row.late) {
                        <span class="wrong">{{ row.late }}</span>
                      }
                    </td>
                    <td role="cell" class="amount">{{ row.owing }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr role="row">
                  <th scope="row" role="rowheader" class="details">Total owing</th>
                  <td role="cell" class="amount">{{ table.owing }}</td>
                </tr>
              </tfoot>
            </table>
            @if (table.overdue) {
              <p>{{ table.overdue }}</p>
            }
          }
          @if (view.tables.length) {
            @if (view.check) {
              <p class="wrong no-print">{{ view.check }}</p>
            }
            <p class="muted">A payment made shortly before this was printed may not show here yet.</p>
            <p class="muted no-print">Money received that is not yet matched to an invoice is not taken off. Look at your bank lines before you send this.</p>
            <p class="actions no-print"><button type="button" (click)="print()">Print</button></p>
          }
        }
      }
    </app-page>
  `,
  styleUrls: ['./reports.css', './owed.css'],
  styles: `.reason { display: block; }`,
})
export class CustomerStatementComponent implements OnChanges {
  readonly date = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #customer = toSignal(inject(ActivatedRoute).fragment);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((date: string) => owed(this.#api, date));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? customerStatementView(now.report, this.#customer() ?? '') : undefined;
  });
  protected readonly business = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.businessName : null;
  });
  protected readonly problem = reportProblem;
  protected readonly worthRetrying = worthRetrying;
  protected asked = '';

  ngOnChanges(): void {
    const now = this.#session.state();
    this.asked = dayAsked(this.date()) ?? today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC');
    void this.store.load(this.asked);
  }

  protected show(event: Event, date: string): void {
    event.preventDefault();
    if (!date) return;
    if (date === this.asked) void this.store.load(date);
    else void this.#router.navigate([], { queryParams: { date }, preserveFragment: true });
  }

  protected print(): void {
    window.print();
  }
}
