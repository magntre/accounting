import { Component, computed, inject, input, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../notice.component.ts';
import { BusinessNameComponent } from '../reports/business-name.component.ts';
import { dayAsked, today } from '../reports/report-texts.ts';
import { ReportStore } from '../reports/report-state.ts';
import { API, SESSION } from '../services.ts';
import { returnPreview } from './return-api.ts';
import { ReturnEntriesComponent } from './return-entries.component.ts';
import { returnProblem, returnView } from './return-view.ts';

@Component({
  selector: 'app-gst-return',
  imports: [BusinessNameComponent, NoticeComponent, ReturnEntriesComponent, RouterLink],
  template: `
    @let now = store.state();
    <app-business-name />
    <h1 tabindex="-1">GST return</h1>
    <p class="muted">A preview. Nothing is sent to Inland Revenue, and nothing is filed or stored: you file the return there yourself.</p>
    <form class="no-print" (submit)="show($event, end.value)">
      <label>
        Period ending
        <input #end type="date" [value]="shown()?.end ?? asked ?? ''" />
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
        @if (shown(); as view) {
          <p>{{ view.title }} {{ view.running }}</p>
          @if (view.unsettled.refused) {
            <app-notice wrong>{{ view.unsettled.refused }}</app-notice>
          }
          @if (view.unsettled.waiting) {
            <p>{{ view.unsettled.waiting }}</p>
          }
          @if (view.uncoded) {
            <app-notice>{{ view.uncoded }} <a routerLink="/bank/lines">Code them</a></app-notice>
          }
          @if (view.heldBack) {
            <app-notice>{{ view.heldBack }}</app-notice>
          }
          @for (warning of view.warnings; track warning) {
            <app-notice>{{ warning }}</app-notice>
          }
          <p class="result">{{ view.result }}</p>
          @if (view.empty) {
            <p>{{ view.empty }}</p>
          }
          <div class="boxes">
            @for (box of view.boxes; track box.number) {
              <details #part (toggle)="part.open">
                <summary>
                  <span class="number">{{ box.number }}</span>
                  <span class="label">{{ box.label }}</span>
                  <span class="amount">{{ box.amount }}</span>
                </summary>
                <div class="inside">
                  @if (box.working) {
                    <p class="muted">{{ box.working }}</p>
                  } @else if (box.entries?.length && part.open) {
                    <app-return-entries [entries]="box.entries!" />
                  } @else if (!box.entries?.length) {
                    <p class="muted">No entries in this box.</p>
                  }
                </div>
              </details>
            }
          </div>
          @if (view.rounding) {
            <p class="muted">{{ view.rounding }}</p>
          }
          @for (group of view.aside; track group.title) {
            <details #part (toggle)="part.open">
              <summary>{{ group.title }}</summary>
              @if (part.open) {
                <app-return-entries [entries]="group.entries" />
              }
              @if (group.total > group.entries.length) {
                <p class="muted">The first {{ group.entries.length }} are listed.</p>
              }
            </details>
          }
          <p class="actions no-print">
            <button type="button" (click)="print()">Print</button>
          </p>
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
    summary {
      cursor: pointer;
      padding: var(--s2) 0;
    }
    .boxes summary {
      display: grid;
      grid-template-columns: 2rem 1fr auto 1rem;
      gap: var(--s2);
      border-bottom: 1px solid var(--line);
    }
    .boxes summary::after {
      content: '▸' / '';
      color: var(--ink-2);
    }
    .boxes [open] summary::after {
      content: '▾' / '';
    }
    .boxes .amount {
      font-variant-numeric: tabular-nums;
      text-align: end;
    }
    .inside {
      padding-inline-start: var(--s6);
    }
    .inside > p {
      margin: 0;
      padding: var(--s2) 0;
    }
    .boxes,
    :host > details {
      max-width: 48rem;
    }
    @media (max-width: 700px) {
      .inside {
        padding-inline-start: 0;
      }
    }
  `,
})
export class ReturnComponent implements OnChanges {
  readonly periodEnd = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((periodEnd: string | undefined) => returnPreview(this.#api, periodEnd));
  protected readonly shown = computed(() => {
    const now = this.store.state();
    const session = this.#session.state();
    if (now.kind !== 'ready' || session.kind !== 'signed-in') return undefined;
    return returnView(now.report, session.session.decimals, today(session.session.timeZone));
  });
  protected readonly problem = returnProblem;
  protected asked: string | undefined;

  ngOnChanges(): void {
    this.asked = dayAsked(this.periodEnd());
    void this.store.load(this.asked);
  }

  protected print(): void {
    window.print();
  }

  protected show(event: Event, periodEnd: string): void {
    event.preventDefault();
    const next = dayAsked(periodEnd);
    if (next === this.asked) void this.store.load(next);
    else void this.#router.navigate([], { queryParams: next ? { periodEnd: next } : {} });
  }
}
