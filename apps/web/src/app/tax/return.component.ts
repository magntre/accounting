import { afterNextRender, Component, computed, inject, Injector, input, signal, viewChild, type ElementRef, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { BusinessNameComponent } from '../reports/business-name.component.ts';
import { dayAsked, today, worthRetrying } from '../reports/report-texts.ts';
import { ReportStore } from '../reports/report-state.ts';
import { API, SESSION } from '../services.ts';
import { returnPreview } from './return-api.ts';
import { offeredDay } from '../books/close-api.ts';
import { FiledElsewhereComponent } from './elsewhere.component.ts';
import { LateReasonsComponent, type Reasoned } from './late-reasons.component.ts';
import { lateChoices, oldGroups, withReason, withoutPeriod, type Chosen } from './late-reasons.ts';
import { FilingFormComponent } from './filing-form.component.ts';
import { FilingStore } from './filing-state.ts';
import { problemWords, standingOf } from './filing-view.ts';
import { RecordedReturnsComponent } from './recorded.component.ts';
import { ReturnBoxesComponent } from './return-boxes.component.ts';
import { ReturnEntriesComponent } from './return-entries.component.ts';
import { alreadyRecorded, returnProblem, returnView } from './return-view.ts';
import type { TaxReturnFiling } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-gst-return',
  imports: [BusinessNameComponent, FilingFormComponent, NoticeComponent, RecordedReturnsComponent, ReturnBoxesComponent, ReturnEntriesComponent, RouterLink, PageComponent, ChartLinkComponent, FiledElsewhereComponent, LateReasonsComponent],
  template: `
    @let now = store.state();
    <app-page heading="GST return">
      <app-business-name />
      <p say class="muted no-print">Nothing is sent to Inland Revenue from here: you file the return with them, then record it.</p>
      <form bar class="bar no-print" (submit)="show($event, end.value)">
        <label>
          Period ending
          <input #end type="date" [value]="shown()?.end ?? asked ?? ''" />
        </label>
        <button type="submit">Show</button>
      </form>
      @if (filing.filed(); as record) {
        <p #done class="no-print" role="status" tabindex="-1">Recorded as filed: the return for the period ending {{ ended(record.period.end) }}.</p>
        @if (offer(); as through) {
          <p class="no-print"><a routerLink="/settings/close" [queryParams]="{ through }">Close the books through {{ ended(through) }}</a>, so that these days do not change by accident.</p>
        }
      }
      <div class="columns">
        <div>
          @switch (now.kind) {
            @case ('loading') {
              <p class="muted" role="status">Adding up…</p>
            }
            @case ('failed') {
              @if (recordedAsked(now.error); as done) {
                @if (done.id) {
                  <p>A return for this period is already recorded. <a [routerLink]="['/tax/return', done.id]">Open the recorded return</a></p>
                } @else {
                  <p>{{ problem(now.error) }}</p>
                }
              } @else {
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
            }
            @case ('ready') {
              @if (shown(); as view) {
                <p>{{ view.title }} {{ view.running }}</p>
                @if (view.unsettled.refused) {
                  <app-notice wrong>{{ view.unsettled.refused }} <a routerLink="/overview/refused">Open Refused bookings</a></app-notice>
                }
                @if (view.unsettled.waiting) {
                  <p>{{ view.unsettled.waiting }}</p>
                }
                @if (view.holding.length) {
                  <ul>
                    @for (held of view.holding; track $index) {
                      <li>{{ held }}</li>
                    }
                  </ul>
                  @if (view.holdingMore) {
                    <p class="muted">{{ view.holdingMore }}</p>
                  }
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
                @if (old().length) {
                  <app-late-reasons [groups]="old()" [chosen]="chosen()" [decimals]="decimals()" (reasoned)="reason($event)" (cleared)="unreason($event)" />
                }
                <p class="result">{{ view.result }}</p>
                @if (view.empty) {
                  <p>{{ view.empty }}</p>
                }
                <app-return-boxes [boxes]="view.boxes" />
                @if (view.rounding) {
                  <p class="muted">{{ view.rounding }}</p>
                }
                @for (group of view.aside; track group.title) {
                  <details #part (toggle)="part.open">
                    <summary>{{ group.title }}</summary>
                    @if (group.help) {
                      <p class="muted">{{ group.help }}</p>
                    }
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
        </div>
        <div class="side no-print">
          <app-filed-elsewhere (recorded)="elsewhere()" />
          @if (shown(); as view) {
            @if (filing.problem(); as problem) {
              <app-notice wrong>{{ problemWords(problem, view.end) }} <app-chart-link [said]="problem.words" /></app-notice>
            }
            @if (standing(); as at) {
              @switch (at.kind) {
                @case ('due') {
                  <app-filing-form [preview]="view.id" [end]="view.end" [today]="today()" [sending]="filing.sending()" [waiting]="store.refreshing()" [moved]="view.moved" [rounded]="!!view.rounding" (filing)="record(view.end, $event)" />
                }
                @case ('open') {
                  <p class="muted">You can record it as filed once the period has ended.</p>
                }
                @case ('earlier') {
                  <p>Record the return for the period <a routerLink="." [queryParams]="{ periodEnd: at.end }">ending {{ at.ending }}</a> first. If it was filed before these books, record it under Returns filed in the old system.</p>
                }
              }
            }
          }
          @let recorded = filing.recorded();
          @if (recorded.kind === 'ready') {
            @if (recorded.stale) {
              <div>
                <app-notice wrong>The recorded returns could not be read again, so this list may be out of date.</app-notice>
                <p><button type="button" (click)="filing.load()">Load them again</button></p>
              </div>
            }
            <app-recorded-returns [returns]="recorded.returns" [decimals]="decimals()" />
          } @else if (recorded.kind === 'failed') {
            <app-notice wrong>The recorded returns could not be loaded, so none can be recorded now.</app-notice>
            <p><button type="button" (click)="filing.load()">Load them again</button></p>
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
    summary {
      cursor: pointer;
      padding: var(--s2) 0;
    }
  `,
})
export class ReturnComponent implements OnChanges {
  protected readonly worthRetrying = worthRetrying;
  readonly periodEnd = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #injector = inject(Injector);
  readonly #session = inject(SESSION);
  protected readonly chosen = signal<Chosen>({});
  protected readonly store = new ReportStore((periodEnd: string | undefined) => returnPreview(this.#api, periodEnd, lateChoices(this.chosen())));
  protected readonly old = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? oldGroups(now.report, this.decimals()) : [];
  });
  protected readonly shown = computed(() => {
    const now = this.store.state();
    const session = this.#session.state();
    if (now.kind !== 'ready' || session.kind !== 'signed-in') return undefined;
    return returnView(now.report, session.session.decimals, today(session.session.timeZone));
  });
  protected readonly filing = new FilingStore(this.#api, () => {
    const session = this.#session.state();
    return session.kind === 'signed-in' ? session.session.currency : '';
  });
  protected readonly today = computed(() => {
    const session = this.#session.state();
    return session.kind === 'signed-in' ? today(session.session.timeZone) : '';
  });
  protected readonly decimals = computed(() => {
    const session = this.#session.state();
    return session.kind === 'signed-in' ? session.session.decimals : 0;
  });
  protected readonly standing = computed(() => {
    const recorded = this.filing.recorded();
    const view = this.shown();
    return recorded.kind === 'ready' && view ? standingOf(recorded.next, view.end, this.today()) : undefined;
  });
  private readonly done = viewChild<ElementRef<HTMLElement>>('done');
  protected readonly ended = (end: string) => formatDay(end, 0);
  protected readonly problem = returnProblem;
  protected recordedAsked(error: ApiError) {
    const recorded = this.filing.recorded();
    return alreadyRecorded(error, recorded.kind === 'ready' ? recorded.returns : [], this.asked);
  }
  protected readonly problemWords = problemWords;
  protected asked: string | undefined;
  protected readonly offer = signal<string | null>(null);

  constructor() {
    void this.filing.load();
  }

  ngOnChanges(): void {
    this.asked = dayAsked(this.periodEnd());
    this.chosen.set({});
    void this.store.load(this.asked);
  }

  protected print(): void {
    window.print();
  }

  protected show(event: Event, periodEnd: string): void {
    event.preventDefault();
    this.filing.forget();
    const next = dayAsked(periodEnd);
    if (next === this.asked) void this.store.load(next);
    else void this.#router.navigate([], { queryParams: next ? { periodEnd: next } : {} });
  }

  protected reason({ end, ids, reason }: Reasoned): void {
    this.chosen.update((was) => withReason(was, end, ids, reason));
    void this.store.refresh(this.asked);
  }

  protected unreason(end: string): void {
    this.chosen.update((was) => withoutPeriod(was, end));
    void this.store.refresh(this.asked);
  }

  protected elsewhere(): void {
    this.filing.forget();
    void this.filing.load();
    if (this.asked !== undefined) void this.#router.navigate([], { queryParams: {} });
    else void this.store.load(this.asked);
  }

  protected async record(end: string, filing: TaxReturnFiling): Promise<void> {
    const from = this.asked;
    this.offer.set(null);
    const outcome = await this.filing.file(end, filing);
    if (outcome === 'filed') this.chosen.set({});
    const session = this.#session.state();
    if (outcome === 'filed' && session.kind === 'signed-in') void offeredDay(this.#api, session.session.permissions).then((day) => this.offer.set(day));
    if (this.asked !== from) return;
    if (outcome === 'filed') afterNextRender(() => this.done()?.nativeElement.focus(), { injector: this.#injector });
    if (outcome === 'filed' && this.asked !== undefined) void this.#router.navigate([], { queryParams: {} });
    else if (outcome !== 'refused') void this.store.load(this.asked);
  }
}
