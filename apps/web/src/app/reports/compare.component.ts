import { afterNextRender, Component, computed, ElementRef, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { fileRows, headingAt, headings, shownForWidth, type FileRow } from '../bank/file-columns.ts';
import { largestFile } from '../books/books-api.ts';
import { API, SESSION } from '../services.ts';
import { CompareEntriesComponent } from './compare-entries.component.ts';
import { CompareGstComponent } from './compare-gst.component.ts';
import { keep, keptFor, type Chosen, type Kept } from './compare-kept.ts';
import { CompareMatchingComponent } from './compare-matching.component.ts';
import { changedSince, draftFor, matchingOf, ready, theirAccounts, unmatched, type Draft } from './compare-matching.ts';
import { CompareStore } from './compare-state.ts';
import { compareProblem } from './compare-texts.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { comparisonView, gstApart, monthGuess, unrealisedApart } from './compare-view.ts';
import { lastMonthEnd, reportProblem, today } from './report-texts.ts';
import { unrated } from '../rates/rates-texts.ts';
import { RateLinkComponent } from '../rates/rate-link.component.ts';

@Component({
  selector: 'app-compare',
  imports: [ChartLinkComponent, CompareEntriesComponent, CompareGstComponent, CompareMatchingComponent, NoticeComponent, PageComponent, RateLinkComponent, RouterLink],
  template: `
    @let now = store.setup();
    @let step = store.run();
    <app-page heading="Compare with your old system">
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          <app-notice wrong>
            {{ problem(now.error) }}
            @if (now.error.requestId) {
              Reference: {{ now.error.requestId }}
            }
          </app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          <form (submit)="compare($event, date.value)">
            <fieldset [disabled]="step.kind === 'comparing'">
              <label>
                Trial balance to the end of
                <input #date type="date" required [value]="asked" (change)="store.forget()" />
              </label>
              <label>
                Their trial balance (CSV)
                <input type="file" accept=".csv,text/csv" (change)="read($event)" />
              </label>
              @if (again()) {
                <p class="muted">Compared again with {{ again() }}, chosen before.</p>
              }
              <p class="muted">Nothing is booked, and the file is not kept. The columns and the matching are remembered.</p>
              @if (unread()) {
                <app-notice wrong>That file could not be read as CSV in UTF-8 of at most {{ size }} KB.</app-notice>
              }
              @if (chosen(); as file) {
                @if (folded()) {
                  <p class="muted">Read with the remembered matching. <button type="button" class="quiet" (click)="unfold()">Change it</button></p>
                } @else {
                  @for (note of notes(); track note) {
                    <app-notice wrong>{{ note }}</app-notice>
                  }
                  <label>
                    Row with the headings
                    <select (change)="headingsOn(+value($event))">
                      @for (row of file.rows.slice(0, widest); track row.skip) {
                        <option [value]="row.skip" [selected]="row.skip === draft()!.skip">{{ row.skip + 1 }}: {{ row.cells.join(', ').slice(0, 60) }}</option>
                      }
                    </select>
                  </label>
                  <app-compare-matching [draft]="draft()!" (draftChange)="change($event)" [names]="names()" [theirs]="theirs()" [accounts]="now.setup.accounts" />
                }
                <button type="submit" class="go" [disabled]="step.kind === 'comparing' || !complete()">Compare</button>
              }
            </fieldset>
          </form>
          <div class="outcome" tabindex="-1">
            @switch (step.kind) {
              @case ('comparing') {
                <p class="muted" role="status">Comparing…</p>
              }
              @case ('failed') {
                <app-notice wrong>
                  @if (step.error.details.length) {
                    @for (detail of step.error.details.slice(0, 20); track $index) {
                      <div>{{ reason(detail) }}</div>
                    }
                    Nothing was compared.
                    <app-chart-link [said]="step.error.details.map(reason)" />
                  } @else {
                    {{ problem(step.error) }}
                    @if (step.error.requestId) {
                      Reference: {{ step.error.requestId }}
                    }
                  }
                </app-notice>
                @if (step.error.details.length) {
                  @if (unrated(step.error.details); as missing) {
                    <app-rate-link [currencies]="missing" [date]="compared()" />
                  }
                }
              }
              @case ('compared') {
                @let view = shown()!;
                @if (view.agrees) {
                  <app-notice>{{ view.agrees }}</app-notice>
                }
                @if (view.waiting) {
                  <p>{{ view.waiting }}</p>
                }
                @if (view.causes.length) {
                  <h2>Causes found: {{ view.causes.length }}</h2>
                  <p class="muted">Likely causes, found without the old system’s entries.</p>
                  <ul class="causes">
                    @for (cause of view.causes; track $index) {
                      <li>
                        {{ cause.text }}: {{ cause.on }}
                        @for (link of cause.links; track $index) {
                          <a [routerLink]="link.path" [queryParams]="link.query ?? {}">{{ link.label }}</a>
                        }
                      </li>
                    }
                  </ul>
                }
                @if (apart(); as two) {
                  <app-notice>
                    GST is held here in two accounts, {{ two[0]!.name }} and {{ two[1]!.name }}, and their file has it in one.
                    <button type="button" (click)="holdAsOne(two)">Hold accounts as one</button>
                  </app-notice>
                }
                @if (revalued()) {
                  <app-notice>
                    Unrealised exchange difference is what your foreign money gained or lost at the closing rate. It stands on a line of its own because no account is chosen for it. If your old system has a row for it, choose an account under ‘Our account for unrealised exchange’ and match their row to the same account.
                    <button type="button" (click)="unfold()">Change the matching</button>
                  </app-notice>
                }
                @for (part of [{ heading: view.causes.length ? 'Left over' : 'Differences', lines: view.differences, note: '' }, { heading: 'Small differences', lines: view.small, note: 'Five cents or less each' + (view.smallSum && ', ' + view.smallSum + ' together') + '.' }]; track part.heading) {
                  @if (part.lines.length) {
                    <h2>{{ part.heading }}</h2>
                    @if (part.note) {
                      <p class="muted">{{ part.note }}</p>
                    }
                    <table class="rows">
                      <caption class="muted">Debits are positive. Difference is ours less theirs.</caption>
                      <thead>
                        <tr>
                          <th scope="col" class="details">Account</th>
                          <th scope="col" class="amount">Theirs</th>
                          <th scope="col" class="amount">Ours</th>
                          <th scope="col" class="amount">Difference</th>
                          <th scope="col" class="amount">Not explained</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (line of part.lines; track $index) {
                          <tr>
                            <th scope="row" class="details">
                              @if (line.entries.length === 1) {
                                <a class="account" routerLink="/reports/account-lines" [queryParams]="line.entries[0]!.query">{{ line.account }}</a>
                              } @else {
                                {{ line.account }}
                                @if (line.entries.length) {
                                  <span class="muted">
                                    Lines of
                                    @for (entry of line.entries; track entry.query.account) {
                                      <a routerLink="/reports/account-lines" [queryParams]="entry.query">{{ entry.label }}</a>
                                    }
                                  </span>
                                }
                              }
                              @if (line.foreign) {
                                <span class="muted">Foreign: it may be the rate.</span>
                              }
                              @if (line.open.length) {
                                <span class="muted">
                                  Open here for exactly that:
                                  @for (link of line.open; track $index) {
                                    <a [routerLink]="link.path">{{ link.label }}</a>{{ link.after }}
                                  }
                                </span>
                              }
                            </th>
                            <td class="amount" data-label="Theirs">{{ line.theirs }}</td>
                            <td class="amount" data-label="Ours">{{ line.ours }}</td>
                            <td class="amount" data-label="Difference">{{ line.difference }}</td>
                            <td class="amount" data-label="Not explained">{{ line.unexplained }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  }
                }
                @for (pair of view.pairs; track pair) {
                  <p>{{ pair }}</p>
                }
                @if (view.differences.length) {
                  <app-compare-entries [store]="store" [date]="compared()" [lines]="step.answer.differences" [accounts]="now.setup.accounts" [before]="month()" (kept)="keepMonth($event)" />
                }
                @if (view.unmatched.length) {
                  <h2>Rows with no account here</h2>
                  <ul>
                    @for (row of view.unmatched; track $index) {
                      <li>{{ row.account }}: {{ row.theirs }}</li>
                    }
                  </ul>
                }
                @if (guessed()) {
                  <app-notice wrong>Most income and expense accounts still differ, and what was found does not explain them. Their file may hold one month instead of the year to date: check that.</app-notice>
                }
              }
            }
          </div>
        }
      }
      <app-compare-gst />
    </app-page>
  `,
  styleUrl: './compare.css',
})
export class CompareComponent {
  protected readonly store = new CompareStore(inject(API));
  protected readonly problem = reportProblem;
  protected readonly reason = compareProblem;
  protected readonly widest = shownForWidth;
  protected readonly unrated = unrated;
  protected readonly compared = signal('');
  protected readonly size = largestFile / 1024;
  protected readonly chosen = signal<Chosen | null>(null);
  protected readonly draft = signal<Draft | null>(null);
  protected readonly unread = signal(false);
  protected readonly folded = signal(false);
  protected readonly notes = signal<readonly string[]>([]);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected asked: string;
  protected readonly again = signal('');
  protected readonly month = signal<Kept['month']>(undefined);
  readonly #session: object | null;

  protected readonly names = computed(() => {
    const row = this.chosen()?.rows.find(({ skip }) => skip === this.draft()?.skip);
    return row ? headings(row) : [];
  });
  protected readonly theirs = computed(() => {
    const file = this.chosen();
    const draft = this.draft();
    return file && draft ? theirAccounts(file.text, draft) : [];
  });
  protected readonly complete = computed(() => {
    const draft = this.draft();
    return Boolean(draft && ready(draft));
  });
  protected readonly shown = computed(() => {
    const step = this.store.run();
    const now = this.store.setup();
    return step.kind === 'compared' && now.kind === 'ready' ? comparisonView(step.answer, now.setup.accounts) : undefined;
  });

  protected readonly apart = computed(() => {
    const step = this.store.run();
    const now = this.store.setup();
    if (step.kind !== 'compared' || now.kind !== 'ready') return undefined;
    const names = new Map(now.setup.accounts.map(({ code, name }) => [code, `${code} ${name}`]));
    return gstApart(step.answer, now.setup.gst)?.map((code) => ({ code, name: names.get(code)! }));
  });
  protected readonly revalued = computed(() => {
    const step = this.store.run();
    return step.kind === 'compared' && unrealisedApart(step.answer);
  });
  protected readonly guessed = computed(() => {
    const step = this.store.run();
    const month = this.store.month();
    return step.kind === 'compared' && monthGuess(step.answer, month.kind === 'compared' ? month.answer : undefined);
  });

  constructor() {
    const state = inject(SESSION).state();
    this.#session = state.kind === 'signed-in' ? state.session : null;
    this.asked = lastMonthEnd(today(state.kind === 'signed-in' ? state.session.timeZone : 'UTC'));
    void this.#open();
  }

  async #open(): Promise<void> {
    const before = keptFor(this.#session);
    if (before) {
      this.asked = before.date;
      this.month.set(before.month);
      this.chosen.set(before.chosen);
      this.draft.set(before.draft);
      this.folded.set(true);
    }
    await this.store.load();
    if (before && this.chosen() === before.chosen) {
      await this.#run(before.date);
      if (this.store.run().kind === 'compared') this.again.set(before.chosen.file.name);
    }
  }

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  protected change(draft: Draft): void {
    this.draft.set(draft);
    this.store.forget();
  }

  protected async read(event: Event): Promise<void> {
    const chooser = event.target as HTMLInputElement;
    const file = chooser.files?.[0];
    this.store.forget();
    keep(this.#session, null);
    this.again.set('');
    this.month.set(undefined);
    this.chosen.set(null);
    this.unread.set(false);
    if (!file) return;
    const bytes = file.size > largestFile ? null : await file.arrayBuffer().catch(() => null);
    const rows = bytes && fileRows(new Uint8Array(bytes));
    if (chooser.files?.[0] !== file) return;
    if (!rows) return this.unread.set(true);
    this.chosen.set({ file, text: new TextDecoder().decode(bytes), rows });
    const now = this.store.setup();
    const held = now.kind === 'ready' ? now.setup.matching : null;
    const at = rows.find(({ skip }) => skip === held?.skip) ?? rows[headingAt(rows)]!;
    this.draft.set(draftFor(at, held));
    const notes = held && now.kind === 'ready' ? changedSince(held, at, this.theirs(), this.#codes(now.setup.accounts)) : [];
    this.notes.set(notes);
    this.folded.set(Boolean(held) && !notes.length && this.complete());
  }

  protected holdAsOne(two: readonly { code: string }[]): void {
    const draft = this.draft()!;
    this.change({ ...draft, together: [...draft.together, two.map(({ code }) => code)] });
    this.unfold();
  }

  protected unfold(): void {
    this.folded.set(false);
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('form select')?.focus(), { injector: this.#injector });
  }

  #codes(accounts: readonly { code: string }[]): ReadonlySet<string> {
    return new Set(accounts.map(({ code }) => code));
  }

  protected headingsOn(skip: number): void {
    const row = this.chosen()!.rows.find((each) => each.skip === skip)!;
    this.change(draftFor(row, matchingOf(this.draft()!)));
  }

  protected async compare(event: Event, date: string): Promise<void> {
    event.preventDefault();
    this.again.set('');
    await this.#run(date);
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.outcome')?.focus(), { injector: this.#injector });
  }

  protected keepMonth(month: NonNullable<Kept['month']>): void {
    this.month.set(month);
    const held = keptFor(this.#session);
    if (held) keep(this.#session, { ...held, month });
  }

  async #run(date: string): Promise<void> {
    const file = this.chosen();
    const draft = this.draft();
    const now = this.store.setup();
    if (!file || !draft || now.kind !== 'ready' || !date || !ready(draft)) return;
    if (date !== keptFor(this.#session)?.date) this.month.set(undefined);
    const left = unmatched(this.theirs(), this.#codes(now.setup.accounts), draft).map(({ code }) => code);
    this.compared.set(date);
    await this.store.compare(file.file, date, matchingOf({ ...draft, left }));
    const compared = this.store.run().kind === 'compared';
    if (compared) {
      this.notes.set([]);
      keep(this.#session, { chosen: file, draft, date, month: this.month() });
    }
    this.folded.set(compared);
    const step = this.store.run();
    const chooser = this.#host.nativeElement.querySelector<HTMLInputElement>('input[type=file]');
    if (step.kind === 'failed' && step.error.code === 'unreadable' && chooser) chooser.value = '';
  }
}
