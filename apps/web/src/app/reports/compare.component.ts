import { afterNextRender, Component, computed, ElementRef, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { fileRows, headingAt, headings, shownForWidth, type FileRow } from '../bank/file-columns.ts';
import { largestFile } from '../books/books-api.ts';
import { API, SESSION } from '../services.ts';
import { CompareMatchingComponent } from './compare-matching.component.ts';
import { changedSince, draftFor, matchingOf, ready, theirAccounts, unmatched, type Draft } from './compare-matching.ts';
import { CompareStore } from './compare-state.ts';
import { compareProblem } from './compare-texts.ts';
import { comparisonView } from './compare-view.ts';
import { lastMonthEnd, reportProblem, today } from './report-texts.ts';

type Chosen = { readonly file: File; readonly text: string; readonly rows: readonly FileRow[] };

@Component({
  selector: 'app-compare',
  imports: [CompareMatchingComponent, NoticeComponent, PageComponent, RouterLink],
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
                    Nothing was compared.
                  } @else {
                    {{ problem(step.error) }}
                  }
                  @if (step.error.requestId) {
                    Reference: {{ step.error.requestId }}
                  }
                </app-notice>
                @if (step.error.details.length) {
                  <ul>
                    @for (detail of step.error.details.slice(0, 20); track $index) {
                      <li>{{ reason(detail) }}</li>
                    }
                  </ul>
                }
              }
              @case ('compared') {
                @let view = shown()!;
                @if (view.agrees) {
                  <app-notice>The two agree.</app-notice>
                }
                @if (view.waiting) {
                  <p>{{ view.waiting }}</p>
                }
                @if (view.monthColumn) {
                  <app-notice wrong>Income and expense differ on nearly every account: a month column was probably picked instead of year to date.</app-notice>
                }
                @if (view.causes.length) {
                  <h2>Causes found: {{ view.causes.length }}</h2>
                  <p class="muted">Likely causes: the old system’s entries are not read.</p>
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
                @for (part of [{ heading: view.causes.length ? 'Left over' : 'Differences', lines: view.differences, note: '' }, { heading: 'Small differences', lines: view.small, note: view.smallSum && 'Five cents or less each, ' + view.smallSum + ' together.' }]; track part.heading) {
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
                              {{ line.account }}
                              @if (line.foreign) {
                                <span class="muted">Foreign: it may be the rate.</span>
                              }
                              @if (line.open.length) {
                                <span class="muted">
                                  Open here for exactly that:
                                  @for (link of line.open; track $index) {
                                    <a [routerLink]="link.path">{{ link.label }}</a>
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
                @if (view.unmatched.length) {
                  <h2>Rows with no account here</h2>
                  <ul>
                    @for (row of view.unmatched; track $index) {
                      <li>{{ row.account }}: {{ row.theirs }}</li>
                    }
                  </ul>
                }
              }
            }
          </div>
        }
      }
    </app-page>
  `,
  styles: `
    fieldset,
    .outcome {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    fieldset {
      margin: 0;
      padding: 0;
      border: 0;
    }
    ul,
    h2,
    p {
      margin: 0;
    }
    table {
      align-self: stretch;
    }
    th span {
      display: block;
      font-weight: 400;
    }
    .causes li {
      margin-bottom: var(--s2);
    }
    .causes a,
    th a {
      display: inline-block;
      margin-left: var(--s2);
    }
    @media screen and (max-width: 700px) {
      thead {
        position: absolute;
        clip-path: inset(50%);
      }
      tbody,
      tr {
        display: block;
      }
      tr {
        border-bottom: 1px solid var(--line);
      }
      .rows th {
        display: block;
        border-bottom: 0;
        text-align: start;
      }
      .rows td {
        display: flex;
        justify-content: space-between;
        border-bottom: 0;
        padding-block: 0;
      }
      td::before {
        content: attr(data-label);
        color: var(--ink-2);
      }
    }
  `,
})
export class CompareComponent {
  protected readonly store = new CompareStore(inject(API));
  protected readonly problem = reportProblem;
  protected readonly reason = compareProblem;
  protected readonly widest = shownForWidth;
  protected readonly size = largestFile / 1024;
  protected readonly chosen = signal<Chosen | null>(null);
  protected readonly draft = signal<Draft | null>(null);
  protected readonly unread = signal(false);
  protected readonly folded = signal(false);
  protected readonly notes = signal<readonly string[]>([]);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly asked: string;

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

  constructor() {
    const session = inject(SESSION).state();
    this.asked = lastMonthEnd(today(session.kind === 'signed-in' ? session.session.timeZone : 'UTC'));
    void this.store.load();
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
    const file = this.chosen();
    const draft = this.draft();
    const now = this.store.setup();
    if (!file || !draft || now.kind !== 'ready' || !date || !ready(draft)) return;
    const left = unmatched(this.theirs(), this.#codes(now.setup.accounts), draft).map(({ code }) => code);
    await this.store.compare(file.file, date, matchingOf({ ...draft, left }));
    const compared = this.store.run().kind === 'compared';
    if (compared) this.notes.set([]);
    this.folded.set(compared);
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.outcome')?.focus(), { injector: this.#injector });
  }
}
