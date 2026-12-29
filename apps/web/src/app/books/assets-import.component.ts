import { Component, computed, ElementRef, inject, Injector, input, output, signal, viewChild } from '@angular/core';
import type { Account, NewFixedAsset, OpeningLine } from '../../../../../libs/api/src/routes.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';
import { ApiError } from '../api.ts';
import { ColumnChooserComponent } from '../bank/column-chooser.component.ts';
import { fileRows, headings, type FileRow } from '../bank/file-columns.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { importFixedAssets } from './assets-api.ts';
import { methods } from './assets-view.ts';
import { accountFor, accountWords, assetFileColumns, beside, chosenColumns, dateAsked, entries, firstColumns, firstNamed, noAnswers, keptColumns, openingLines, stillNeeded, tooManyNames, totalProblems, totalRows, unknownMethods, written, type Answers, type AssetChoice, type AssetColumn } from './assets-file.ts';
import { sendProblems } from './assets-refusal.ts';
import { largestFile, readFile, readOpening } from './books-api.ts';
import { orderWays, type DateOrder } from './date-order.ts';

type Checked = { csv: string; rows: readonly number[]; bought: readonly [string, string]; rates: readonly [string, string]; unsent: boolean; openedOn: string; added: number; lines: readonly OpeningLine[] | null; totalRow: number | undefined };

const largest = 1024 * 1024;
const maybeAdded = 'The assets may have been added: look at the register above before adding again.';

@Component({
  selector: 'app-assets-import',
  imports: [ColumnChooserComponent, NoticeComponent, SayDirective],
  template: `
    <h2 id="import">Bring them over from a file</h2>
    <p class="muted">For moving from another system: a CSV file of its depreciation schedule at a year end. Every row is checked first, and nothing is added until all of them are right.</p>
    <label>Depreciation schedule, CSV <input #chosen type="file" accept=".csv,text/csv" [disabled]="busy()" (change)="choose(chosen)" /></label>
    @if (rows(); as file) {
      @let now = choice()!;
      <app-column-chooser [rows]="file" [at]="now.at" [columns]="columns" [chosen]="now" (headingsOn)="headingsOn($event)" (picked)="pick($event.key, $event.column)" />
      @if (dates(); as asked) {
        <fieldset>
          <legend>How are the dates written?</legend>
          @for (each of asked.ways; track each.order) {
            <label class="tick check">
              <input type="radio" name="asset-date-order" [checked]="now.order === each.order" (change)="ordered(each.order)" />
              {{ asked.written }} is {{ each.day }}
            </label>
          }
        </fieldset>
      }
      <div class="pair">
        <label>Tax values are at, the last day of a financial year <input type="date" [value]="answers().yearEnd" (input)="yearEnd(value($event))" /></label>
        @if (!now.account) {
          <label>
            Asset account for every row
            <select (change)="every(value($event))">
              <option value="">Choose one</option>
              @for (account of choices(); track account.code) {
                <option [value]="account.code" [selected]="account.code === answers().everyAccount">{{ account.code }} {{ account.name }}</option>
              }
            </select>
          </label>
        }
      </div>
      @if (words().length) {
        <fieldset>
          <legend>Accounts in the file</legend>
          @for (word of words(); track word) {
            <label>
              {{ word }}
              <select (change)="match(word, value($event))">
                <option value="" [selected]="!matches().get(word)">Choose an account</option>
                @for (account of choices(); track account.code) {
                  <option [value]="account.code" [selected]="matches().get(word) === account.code">{{ account.code }} {{ account.name }}</option>
                }
              </select>
            </label>
          }
        </fieldset>
      }
      @if (methodNames().length) {
        <fieldset>
          <legend>Methods in the file</legend>
          @for (word of methodNames(); track word) {
            <label>
              {{ word }}
              <select (change)="method(word, value($event))">
                <option value="">Choose a method</option>
                @for (each of methodChoices; track each[0]) {
                  <option [value]="each[0]" [selected]="methodOf().get(word) === each[0]">{{ each[1] }}</option>
                }
              </select>
            </label>
          }
        </fieldset>
      }
      @if (used().length) {
        <fieldset>
          <legend>Accumulated depreciation, if you keep it on an account of its own</legend>
          @for (code of used(); track code) {
            <label>
              For assets on {{ named(code) }}
              <select (change)="depreciation(code, value($event))">
                <option value="">None</option>
                @for (account of choices(); track account.code) {
                  @if (account.code !== code) {
                    <option [value]="account.code" [selected]="account.code === answers().accumulated[code]">{{ account.code }} {{ account.name }}</option>
                  }
                }
              </select>
            </label>
          }
        </fieldset>
      }
      <p><button type="button" [disabled]="busy()" (click)="check()">Check the file</button></p>
    }
    <div class="outcome" tabindex="-1">
      @if (problems().length) {
        <app-notice wrong>
          @for (problem of problems(); track problem) {
            <span class="problem">{{ problem }}</span>
          }
        </app-notice>
      }
      @if (checked(); as ready) {
        <p appSay>{{ ready.added === 1 ? '1 asset is' : ready.added + ' assets are' }} ready to add.</p>
        <p class="muted">Read as bought from {{ day(ready.bought[0]) }} to {{ day(ready.bought[1]) }}, at rates from {{ ready.rates[0] }}% to {{ ready.rates[1] }}% a year.</p>
        @if (ready.totalRow) {
          <p class="muted">Row {{ ready.totalRow }} is the total row. It is not added.</p>
        }
        @if (ready.unsent) {
          <p class="muted">These opening balances are not booked yet.</p>
        }
        <div class="sample" tabindex="0" role="region" aria-label="Tax values beside opening balances">
          <table class="rows stack">
            <caption class="muted">For information: these need not be equal. Tax values are the file’s at {{ day(answers().yearEnd) }}{{ ready.lines ? '; opening balances are at ' + day(ready.openedOn) + ', less accumulated depreciation' : '' }}.</caption>
            <thead>
              <tr>
                <th scope="col">Asset account</th>
                <th scope="col" class="amount">Tax value in the file</th>
                <th scope="col" class="amount">Opening balance</th>
              </tr>
            </thead>
            <tbody>
              @for (each of totals(); track each.codes[0]) {
                <tr>
                  <td>
                    @for (code of each.codes; track code) {
                      <span class="problem">{{ named(code) }}</span>
                    }
                    @if (each.opening !== null && each.opening !== each.taxValue) {
                      <strong class="problem">Differs by {{ apart(each.taxValue, each.opening) }}</strong>
                    }
                  </td>
                  <td class="amount" data-label="Tax value in the file">{{ figure(each.taxValue) }}</td>
                  <td class="amount" data-label="Opening balance">{{ each.opening === null ? 'None in the books' : figure(each.opening) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <p class="muted">Adding books nothing.</p>
        <p><button type="button" class="go" [disabled]="busy()" (click)="add()">Add {{ ready.added === 1 ? '1 asset' : ready.added + ' assets' }}</button></p>
      }
    </div>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--s3);
      margin-top: var(--s4);
      max-width: 44rem;
    }
    h2,
    p {
      margin: 0;
    }
    fieldset,
    .outcome {
      display: grid;
      gap: var(--s3);
      min-width: 0;
    }
    :host,
    fieldset,
    .outcome {
      grid-template-columns: minmax(0, 1fr);
    }
    label,
    select,
    input {
      min-width: 0;
      max-width: 100%;
    }
    .problem {
      display: block;
    }
    .sample {
      overflow: auto;
    }
  `,
})
export class AssetsImportComponent {
  readonly choices = input.required<readonly Account[]>();
  readonly added = output<number>();
  protected readonly chosen = viewChild.required<ElementRef<HTMLInputElement>>('chosen');
  readonly #api = inject(API);
  readonly #session = journalSession();
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  #picked = 0;
  #edit = 0;
  #last: readonly FileRow[] | null = null;
  protected readonly columns = assetFileColumns;
  protected readonly methodChoices = Object.entries(methods);
  protected readonly rows = signal<readonly FileRow[] | null>(null);
  protected readonly choice = signal<AssetChoice | undefined>(undefined);
  protected readonly answers = signal<Answers>(noAnswers);
  protected readonly busy = signal(false);
  protected readonly problems = signal<readonly string[]>([]);
  protected readonly checked = signal<Checked | null>(null);
  protected readonly read = computed(() => {
    const rows = this.rows();
    return rows ? entries(rows, this.choice()!) : [];
  });
  protected readonly words = computed(() => (this.choice()?.account && !tooManyNames(this.read()) ? accountWords(this.read(), this.choices()) : []));
  protected readonly matches = computed(() => new Map(this.words().map((word) => [word, accountFor(word, this.answers(), this.choices())])));
  protected readonly methodNames = computed(() => unknownMethods(this.read()));
  protected readonly methodOf = computed(() => new Map(Object.entries(this.answers().methods)));
  protected readonly dates = computed(() => {
    const choice = this.choice();
    const example = choice && dateAsked(this.read(), choice);
    return example ? { written: example, ways: orderWays(example) } : undefined;
  });
  protected readonly used = computed(() => {
    const choice = this.choice();
    if (!choice) return [];
    const codes = choice.account ? this.read().map(({ account }) => accountFor(account, this.answers(), this.choices())) : [this.answers().everyAccount];
    return [...new Set(codes.filter(Boolean))];
  });
  protected readonly totals = computed(() => {
    const ready = this.checked();
    return ready ? beside(this.read(), this.choice()!, this.answers(), this.choices(), ready.lines, this.#session.currency(), this.#session.decimals()) : [];
  });

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected named(code: string): string {
    const account = this.choices().find((each) => each.code === code);
    return account ? `${code} ${account.name}` : code;
  }

  protected day(date: string): string {
    return formatDay(date, 0);
  }

  protected figure(minor: bigint): string {
    return formatFigure(String(minor), this.#session.decimals());
  }

  protected apart(one: bigint, other: bigint): string {
    return this.figure(one > other ? one - other : other - one);
  }

  protected async choose(chosen: HTMLInputElement): Promise<void> {
    const picked = ++this.#picked;
    this.#forget();
    this.rows.set(null);
    const file = chosen.files?.[0];
    if (!file) return;
    const bytes = await readFile(file, largest)
      .then((blob) => blob.arrayBuffer())
      .catch(() => null);
    if (picked !== this.#picked) return;
    const rows = bytes && fileRows(new Uint8Array(bytes));
    if (!rows) return this.problems.set(['The file could not be read. Save it as CSV UTF-8, no more than 1 MB, and choose it again. Nothing was sent.']);
    const before = this.choice();
    const kept = this.#last && before ? keptColumns(rows, headings(this.#last[before.at]!), before) : undefined;
    if (!kept) this.answers.update(({ yearEnd }) => ({ ...noAnswers, yearEnd }));
    this.choice.set(kept ?? firstColumns(rows));
    this.#last = rows;
    this.rows.set(rows);
  }

  protected headingsOn(at: number): void {
    this.#forget();
    this.choice.set(chosenColumns(this.rows()!, at, this.choice()));
  }

  protected pick(key: AssetColumn, name: string): void {
    this.#forget();
    this.choice.update((now) => ({ ...now!, [key]: name, ...((key === 'bought' || key === 'available') && { order: '' as const }) }));
  }

  protected ordered(order: DateOrder): void {
    this.#forget();
    this.choice.update((now) => ({ ...now!, order }));
  }

  protected yearEnd(yearEnd: string): void {
    this.#answer({ yearEnd });
  }

  protected every(everyAccount: string): void {
    this.#answer({ everyAccount });
  }

  protected match(word: string, code: string): void {
    this.#answer({ accounts: { ...this.answers().accounts, [word]: code } });
  }

  protected method(word: string, method: string): void {
    this.#answer({ methods: { ...this.answers().methods, [word]: method as NewFixedAsset['method'] } });
  }

  protected depreciation(account: string, code: string): void {
    this.#answer({ accumulated: { ...this.answers().accumulated, [account]: code } });
  }

  protected async check(): Promise<void> {
    this.#forget();
    const edit = this.#edit;
    const choice = this.choice()!;
    const missing = stillNeeded(choice, this.answers(), this.read());
    const totals = totalRows(this.rows()!, choice);
    const file = missing ? undefined : written(this.read(), choice, this.answers(), this.choices());
    if (!file || 'unread' in file) return this.#show(file ? firstNamed(file.unread) : [missing!]);
    const off = totalProblems(totals, this.read(), choice, this.#session.currency(), this.#session.decimals());
    if (off.length) return this.#show(off);
    if (new Blob([file.csv]).size > largestFile) return this.#show(['The rows are too large to send at once. Split the file and bring them over in parts.']);
    await this.#send(file.rows, '', async () => {
      const [{ added }, opening] = await Promise.all([this.#import(file.csv, true), readOpening(this.#api)]);
      if (edit !== this.#edit) return;
      this.checked.set({ csv: file.csv, rows: file.rows, bought: file.bought, rates: file.rates, unsent: opening.opening?.state === 'pending', openedOn: opening.opening?.date ?? '', added, lines: openingLines(opening.opening), totalRow: totals[0]?.row });
      this.#show([]);
    });
  }

  protected async add(): Promise<void> {
    const { csv, rows } = this.checked()!;
    await this.#send(rows, maybeAdded, async () => {
      const { added } = await this.#import(csv, false);
      this.#forget();
      this.rows.set(null);
      this.chosen().nativeElement.value = '';
      this.added.emit(added);
    });
  }

  #import(csv: string, dryRun: boolean) {
    return importFixedAssets(this.#api, new Blob([csv]), dryRun);
  }

  async #send(rows: readonly number[], unanswered: string, work: () => Promise<void>): Promise<void> {
    const picked = this.#picked;
    const edit = this.#edit;
    this.busy.set(true);
    try {
      await work();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (picked !== this.#picked || (!unanswered && edit !== this.#edit)) return;
      this.checked.set(null);
      this.#show(sendProblems(error, rows, this.choice()!, unanswered));
    } finally {
      this.busy.set(false);
    }
  }

  #answer(change: Partial<Answers>): void {
    this.#forget();
    this.answers.update((now) => ({ ...now, ...change }));
  }

  #forget(): void {
    this.#edit += 1;
    this.problems.set([]);
    this.checked.set(null);
  }

  #show(problems: readonly string[]): void {
    this.problems.set(problems);
    focusAfterRender(this.#host.nativeElement, '.outcome', this.#injector);
  }
}
