import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, linkedSignal, output, signal, type OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CompareLine } from '../../../../../libs/api/src/routes.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { fileRows, headingAt, headingRows, headings } from '../bank/file-columns.ts';
import { entriesProblem, entriesView } from './compare-entries-view.ts';
import { entriesFit, entriesReady, largestEntries, entryColumns, entryDraft, readAs, stillToChoose, type EntryDraft } from './compare-entries.ts';
import type { Chosen, Kept } from './compare-kept.ts';
import type { CompareStore } from './compare-state.ts';

type Column = 'date' | 'account' | 'amount' | 'debit' | 'credit' | 'description' | 'reference' | 'totalColumn';

@Component({
  selector: 'app-compare-entries',
  imports: [NoticeComponent, RouterLink],
  template: `
    @let step = store().month();
    <h2>Find the entries behind the differences</h2>
    <p class="muted">Save every account’s entries of that month in the old system as CSV, on the accrual (invoice) basis, with the account code on every row and no total under each account. The file is not kept.</p>
    <form (submit)="find($event)">
      <fieldset [disabled]="step.kind === 'comparing'">
        <label>
          Their entries of the month (CSV)
          <input type="file" accept=".csv,text/csv" (change)="read($event)" />
        </label>
        @if (chosen(); as file) {
          <p class="muted">Chosen: {{ file.file.name }}</p>
        }
        @if (unread()) {
          <app-notice wrong>That file could not be read as CSV in UTF-8 of at most {{ size }} KB.</app-notice>
        }
        @if (chosen(); as file) {
          @let now = draft()!;
          @if (opened()) {
            <div class="pair">
              <label>
                Row with the headings of the entries
                <select (change)="headingsOn(+value($event))">
                  @for (row of widest(); track row.skip) {
                    <option [value]="row.skip" [selected]="row.skip === now.skip">{{ row.skip + 1 }}: {{ row.cells.join(', ').slice(0, 60) }}</option>
                  }
                </select>
              </label>
              <label>
                Dates are written
                <select (change)="set({ format: value($event) === 'YYYY-MM-DD' ? 'YYYY-MM-DD' : 'DD/MM/YYYY' })">
                  <option value="DD/MM/YYYY" [selected]="now.format === 'DD/MM/YYYY'">29/12/2026 or 29 Dec 2026</option>
                  <option value="YYYY-MM-DD" [selected]="now.format === 'YYYY-MM-DD'">2026-12-29 or 29 Dec 2026</option>
                </select>
              </label>
              <label>
                Amounts of the entries are
                <select (change)="set({ sides: value($event) === 'sides' })">
                  <option value="sides" [selected]="now.sides">Debit and credit columns</option>
                  <option value="signed" [selected]="!now.sides">One column, credits with a minus</option>
                </select>
              </label>
              @for (field of columns(); track field.key) {
                <label>
                  {{ field.label }}
                  <select (change)="column(field.key, value($event))">
                    <option value="">{{ field.none }}</option>
                    @for (name of names(); track name) {
                      <option [value]="name" [selected]="name === now[field.key]">{{ name }}</option>
                    }
                  </select>
                </label>
              }
              <label>
                Text of the total row of the entries, if any
                <input autocomplete="off" [value]="now.totalText" (input)="set({ totalText: value($event) })" />
              </label>
            </div>
          } @else {
            <p class="muted">Read as: {{ readAs(now) }}. <button type="button" class="quiet" (click)="open()">Change</button></p>
          }
        }
        @if (noFile()) {
          <app-notice wrong>Choose a file first.</app-notice>
        }
        <button type="submit" [disabled]="step.kind === 'comparing' || (chosen() && !complete())" [attr.aria-describedby]="missing() ? 'entries-missing' : null">Find the entries</button>
        @if (missing()) {
          <p id="entries-missing" class="muted">To find the entries, choose: {{ missing() }}.</p>
        }
      </fieldset>
    </form>
    @switch (step.kind) {
      @case ('comparing') {
        <p class="muted" role="status">Pairing the entries…</p>
      }
      @case ('failed') {
        @let why = problem(step.error);
        <app-notice wrong>
          {{ why.text }}
          @if (step.error.requestId) {
            Reference: {{ step.error.requestId }}
          }
        </app-notice>
        <ul>
          @for (detail of why.details; track $index) {
            <li>{{ detail }}</li>
          }
        </ul>
      }
      @case ('compared') {
        @let view = shown()!;
        @for (note of view.notes; track note) {
          <p>{{ note }}</p>
        }
        @for (account of view.accounts; track account.account) {
          <section>
            <h3>{{ account.account }}</h3>
            <p>{{ account.sum }}</p>
            @for (group of account.groups; track group.heading) {
              <h4>{{ group.heading }}</h4>
              <p class="muted">{{ group.advice }}</p>
              <ul>
                @for (item of group.items; track $index) {
                  <li>
                    @if (item.ours) {
                      <span>Here: {{ item.ours }}</span>
                    }
                    @if (item.theirs) {
                      <span>Old system: {{ item.theirs }}</span>
                    }
                    @for (link of item.links; track $index) {
                      <a [routerLink]="link.path" [queryParams]="link.query">{{ link.label }}</a>
                    }
                  </li>
                }
              </ul>
            }
            @if (account.more) {
              <p class="muted">{{ account.more }}</p>
            }
          </section>
        }
      }
    }
  `,
  styleUrl: './compare-entries.css',
})
export class CompareEntriesComponent implements OnInit {
  readonly store = input.required<CompareStore>();
  readonly date = input.required<string>();
  readonly lines = input.required<readonly CompareLine[]>();
  readonly accounts = input.required<readonly { code: string; name: string }[]>();
  readonly before = input<Kept['month']>();
  readonly kept = output<NonNullable<Kept['month']>>();

  protected readonly problem = entriesProblem;
  protected readonly size = largestEntries / 1024;
  protected readonly chosen = linkedSignal<Chosen | null>(() => this.before()?.chosen ?? null);
  protected readonly draft = linkedSignal<EntryDraft | null>(() => this.before()?.draft ?? null);
  protected readonly unread = signal(false);
  protected readonly noFile = signal(false);
  protected readonly opened = signal(false);
  protected readonly readAs = readAs;
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  protected readonly widest = computed(() => headingRows(this.chosen()?.rows ?? []));
  protected readonly names = computed(() => {
    const row = this.chosen()?.rows.find(({ skip }) => skip === this.draft()?.skip);
    return row ? headings(row) : [];
  });
  protected readonly complete = computed(() => {
    const draft = this.draft();
    return Boolean(draft && entriesReady(draft));
  });
  protected readonly missing = computed(() => {
    const draft = this.draft();
    return this.chosen() && draft ? stillToChoose(draft).join(', ') : '';
  });
  protected readonly columns = computed((): { key: Column; label: string; none: string }[] => [
    { key: 'date', label: 'Date column', none: 'Choose one' },
    { key: 'account', label: 'Account code column of the entries', none: 'Choose one' },
    ...(this.draft()?.sides
      ? ([
          { key: 'debit', label: 'Debit column of the entries', none: 'Choose one' },
          { key: 'credit', label: 'Credit column of the entries', none: 'Choose one' },
        ] as const)
      : ([{ key: 'amount', label: 'Amount column of the entries', none: 'Choose one' }] as const)),
    { key: 'description', label: 'Description column', none: 'None' },
    { key: 'reference', label: 'Reference or number column', none: 'None' },
    ...(this.draft()?.totalText ? ([{ key: 'totalColumn', label: 'Column the total text is in', none: 'Choose one' }] as const) : []),
  ]);
  protected readonly shown = computed(() => {
    const step = this.store().month();
    if (step.kind !== 'compared') return undefined;
    const differences = new Map(this.#asked().map(({ code, ours, theirs }) => [code, BigInt(ours) - BigInt(theirs)]));
    const names = new Map([...this.accounts(), ...this.#asked().map(({ code, name }) => ({ code, name }))].map(({ code, name }) => [code, [code, name].filter(Boolean).join(' ')]));
    return entriesView(step.answer, differences, names);
  });
  readonly #asked = computed(() => {
    const known = new Set(this.accounts().map(({ code }) => code));
    return this.lines().filter((line): line is typeof line & { code: string } => Boolean(line.code?.split(' + ').every((member) => known.has(member))));
  });

  ngOnInit(): void {
    if (this.before()) void this.#run();
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected set(part: Partial<EntryDraft>): void {
    this.draft.update((now) => now && { ...now, ...part });
    this.store().forgetMonth();
  }

  protected open(): void {
    this.opened.set(true);
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('form select')?.focus(), { injector: this.#injector });
  }

  protected column(key: Column, value: string): void {
    this.set({ [key]: value });
  }

  protected headingsOn(skip: number): void {
    const rows = this.chosen()!.rows;
    this.draft.set(entryDraft(rows, rows.find((row) => row.skip === skip)!, entryColumns(this.draft()!)));
    this.store().forgetMonth();
  }

  protected async read(event: Event): Promise<void> {
    const chooser = event.target as HTMLInputElement;
    const file = chooser.files?.[0];
    this.store().forgetMonth();
    this.chosen.set(null);
    this.unread.set(false);
    this.noFile.set(false);
    if (!file) return;
    const bytes = file.size > largestEntries ? null : await file.arrayBuffer().catch(() => null);
    const rows = bytes && fileRows(new Uint8Array(bytes));
    if (chooser.files?.[0] !== file) return;
    if (!rows) return this.unread.set(true);
    const now = this.store().setup();
    const held = now.kind === 'ready' ? now.setup.matching?.entries : undefined;
    const row = rows.find(({ skip }) => skip === (held?.skip ?? -1)) ?? rows[headingAt(rows)]!;
    const draft = entryDraft(rows, row, held);
    this.draft.set(draft);
    this.opened.set(!entriesFit(rows, draft));
    this.chosen.set({ file, text: '', rows });
  }

  protected async find(event: Event): Promise<void> {
    event.preventDefault();
    this.noFile.set(!this.chosen() && !this.unread());
    await this.#run();
  }

  async #run(): Promise<void> {
    const chosen = this.chosen();
    const draft = this.draft();
    if (!chosen || !draft || !entriesReady(draft)) return;
    await this.store().compareMonth(chosen.file, this.date(), this.#asked().map(({ code }) => code), entryColumns(draft));
    const step = this.store().month();
    if (step.kind === 'compared') this.kept.emit({ chosen, draft });
    if (step.kind !== 'failed') return;
    this.opened.set(true);
    if (step.error.code !== 'unreadable') return;
    this.chosen.set(null);
    this.#host.nativeElement.querySelectorAll<HTMLInputElement>('input[type=file]').forEach((chooser) => (chooser.value = ''));
  }
}
