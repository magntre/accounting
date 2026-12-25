import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { BusinessNameComponent } from '../reports/business-name.component.ts';
import { ReportStore } from '../reports/report-state.ts';
import { API, SESSION } from '../services.ts';
import { filedProblem, filedView } from './filed-view.ts';
import { ReturnBoxesComponent } from './return-boxes.component.ts';
import { taxReturn, taxReturnExportPath } from './return-api.ts';

@Component({
  selector: 'app-filed-return',
  imports: [BusinessNameComponent, NoticeComponent, ReturnBoxesComponent, RouterLink],
  template: `
    @let now = store.state();
    <app-business-name />
    <h1 tabindex="-1">Recorded GST return</h1>
    <p class="no-print"><a routerLink="/tax/return">Back to the GST return</a></p>
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Reading the return…</p>
      }
      @case ('failed') {
        <app-notice wrong>
          {{ problem(now.error) }}
          @if (now.error.requestId) {
            Reference: {{ now.error.requestId }}
          }
        </app-notice>
        <p><button type="button" (click)="store.load(id())">Try again</button></p>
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
  `,
  styleUrl: '../reports/reports.css',
  styles: `
    .result {
      font-size: 1.25rem;
      font-weight: var(--strong);
    }
  `,
})
export class FiledReturnComponent implements OnChanges {
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((id: string) => taxReturn(this.#api, id, this.#signedIn()?.currency ?? ''));
  readonly #signedIn = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session : undefined;
  });
  protected readonly shown = computed(() => {
    const now = this.store.state();
    const session = this.#signedIn();
    return now.kind === 'ready' && session ? filedView(now.report, session.decimals) : undefined;
  });
  protected readonly file = computed(() => taxReturnExportPath(this.id()));
  protected readonly problem = filedProblem;

  ngOnChanges(): void {
    void this.store.load(this.id());
  }

  protected print(): void {
    window.print();
  }
}
