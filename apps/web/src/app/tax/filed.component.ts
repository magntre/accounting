import { Component, computed, inject, input, signal, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { BusinessNameComponent } from '../reports/business-name.component.ts';
import { ReportStore } from '../reports/report-state.ts';
import { today, worthRetrying } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { AmendmentComponent } from './amendment.component.ts';
import { WithdrawComponent } from './withdraw.component.ts';
import { filedProblem, filedView } from './filed-view.ts';
import { ReturnBoxesComponent } from './return-boxes.component.ts';
import { taxReturn, taxReturnExportPath } from './return-api.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-filed-return',
  imports: [AmendmentComponent, WithdrawComponent, BusinessNameComponent, NoticeComponent, ReturnBoxesComponent, RouterLink, PageComponent, ChartLinkComponent, SayDirective],
  template: `
    @let now = store.state();
    <app-page heading="Recorded GST return">
      <app-business-name />
      <a back routerLink="/tax/return"><span aria-hidden="true">‹</span> GST return</a>
      @if (recorded()?.id === id()) {
        <p class="no-print" appSay>{{ recorded()?.words }}</p>
      }
      <div class="columns">
        <div>
          @switch (now.kind) {
            @case ('loading') {
              <p class="muted" role="status">Reading the return…</p>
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
                <p><button type="button" (click)="store.load(id())">Try again</button></p>
              }
            }
            @case ('ready') {
              @if (shown(); as view) {
                <p>{{ view.title }}</p>
                @if (view.reference) {
                  <p>Reference: {{ view.reference }}</p>
                }
                @if (view.note) {
                  <p>Note: {{ view.note }}</p>
                }
                @if (view.changeOnly) {
                  <app-notice>These figures are the change only.</app-notice>
                }
                @if (view.boxes) {
                  <p class="result">{{ view.result }}</p>
                  <app-return-boxes [boxes]="view.boxes" [printWhole]="true" />
                  @if (view.reasons.length) {
                    <h2>Reasons given for late entries</h2>
                    <ul>
                      @for (reason of view.reasons; track reason.id) {
                        <li>{{ reason.words }}</li>
                      }
                    </ul>
                  }
                  <p class="actions no-print">
                    <button type="button" (click)="print()">Print</button>
                    <a [href]="file()" download>Download CSV</a>
                  </p>
                } @else {
                  <p class="muted">No figures are kept here.</p>
                }
              }
            }
          }
        </div>
        <div class="side no-print">
          @if (shown() && signedIn(); as session) {
            @if (now.kind === 'ready') {
              <app-amendment [record]="now.report" [today]="todayIn(session.timeZone)" [currency]="session.currency" [decimals]="session.decimals" (recorded)="after($event)" />
              <app-withdraw [record]="now.report" [currency]="session.currency" [timeZone]="session.timeZone" (recorded)="after($event)" />
            }
          }
        </div>
      </div>
    </app-page>
  `,
  styleUrls: ['../reports/reports.css', './columns.css'],
  styles: `
    .result {
      font-size: 1.25rem;
      font-weight: var(--strong);
    }
  `,
})
export class FiledReturnComponent implements OnChanges {
  protected readonly worthRetrying = worthRetrying;
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  protected readonly recorded = signal<{ readonly id: string; readonly words: string } | undefined>(undefined);
  protected readonly todayIn = today;
  protected readonly store = new ReportStore((id: string) => taxReturn(this.#api, id, this.signedIn()?.currency ?? ''));
  protected readonly signedIn = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session : undefined;
  });
  protected readonly shown = computed(() => {
    const now = this.store.state();
    const session = this.signedIn();
    return now.kind === 'ready' && session ? filedView(now.report, session.decimals) : undefined;
  });
  protected readonly file = computed(() => taxReturnExportPath(this.id()));
  protected readonly problem = filedProblem;

  ngOnChanges(): void {
    void this.store.load(this.id());
  }

  protected after(done: { readonly id: string; readonly words: string }): void {
    this.recorded.set(done);
    if (done.id === this.id()) void this.store.load(done.id);
    else void this.#router.navigate(['/tax/return', done.id]);
  }

  protected print(): void {
    window.print();
  }
}
