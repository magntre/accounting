import { Component, computed, input, linkedSignal, signal } from '@angular/core';
import { dateFormats } from '../../../../../libs/api/src/bank-text.ts';
import { largestFile } from '../books/books-api.ts';
import type { BankMapping } from './accounts-api.ts';
import { columnsAt, fileRows, headingAt, headingRows, headings, isLine, isUtf8, mostColumns, rowsRead, signsMixed, unreadFile, type FileRow } from './file-columns.ts';

@Component({
  selector: 'app-mapping-fields',
  template: `
    @let now = chosen();
    @let view = shown();
    <label>
      Pick the columns from one of the bank’s CSV files
      <input #chooser type="file" accept=".csv,text/csv" (change)="choose($event)" />
    </label>
    <p class="muted">The file is read here in your browser. It is not sent or kept.</p>
    @if (unread() === 'not-utf-8') {
      <p role="alert">That file is not UTF-8 text. Save it again as UTF-8, or write the headings below instead.</p>
    } @else if (unread()) {
      <p role="alert">That file could not be read as CSV of at most {{ size }} KB. Write the headings below instead.</p>
    }
    @if (view) {
      <input type="hidden" name="picked" value="yes" />
      <label>
        Row with the headings
        <select name="skip" (change)="headingsOn(+value($event))">
          @for (each of view.first; track each.skip) {
            <option [value]="each.skip" [selected]="each.skip === view.row.skip">{{ each.skip + 1 }}: {{ each.cells.join(', ').slice(0, 60) }}</option>
          }
        </select>
      </label>
      @if (view.line) {
        <p role="alert">This row is a bank line, not headings. Choose the row with the headings. A file without one cannot be used.</p>
      }
      <div class="sample" tabindex="0" role="region" aria-label="First rows of the file">
        <table class="rows">
          <thead>
            <tr>
              @for (cell of view.row.cells.slice(0, widest); track $index) {
                <th scope="col">{{ cell }}</th>
              }
            </tr>
          </thead>
          <tbody>
            @for (each of view.sample; track each.skip) {
              <tr>
                @for (cell of each.cells.slice(0, widest); track $index) {
                  <td>{{ cell }}</td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else {
      <p class="muted">Or write each heading as the file has it.</p>
    }
    <fieldset>
      <legend>Amounts</legend>
      <label class="tick check">
        <input type="radio" name="amounts" value="one" [checked]="!two()" (change)="columns(false)" />
        In one column
      </label>
      <label class="tick check">
        <input type="radio" name="amounts" value="two" [checked]="two()" (change)="columns(true)" />
        Money in and money out in two columns
      </label>
    </fieldset>
    <div class="pair">
      <label>
        Date column
        @if (view) {
          <select name="date" (change)="set({ date: { column: value($event), format: now.date.format } })">
            <option value="">Choose one</option>
            @for (name of view.names; track name) {
              <option [value]="name" [selected]="name === now.date.column">{{ name }}</option>
            }
          </select>
        } @else {
          <input name="date" autocomplete="off" [value]="now.date.column" (input)="set({ date: { column: value($event), format: now.date.format } })" />
        }
      </label>
      <label>
        Dates are written
        <select name="format" (change)="set({ date: { column: now.date.column, format: dateFormat(value($event)) } })">
          <option value="DD/MM/YYYY" [selected]="now.date.format === 'DD/MM/YYYY'">Day, month, year: 29/12/2026 or 29/12/26</option>
          <option value="MM/DD/YYYY" [selected]="now.date.format === 'MM/DD/YYYY'">Month, day, year: 12/29/2026</option>
          <option value="YYYY-MM-DD" [selected]="now.date.format === 'YYYY-MM-DD'">Year, month, day: 2026-12-29 or 2026/12/29</option>
        </select>
      </label>
      @if (two(); as pair) {
      <label>
        Money in column
        @if (view) {
          <select name="moneyIn" (change)="set({ amount: { in: value($event), out: pair.out } })">
            <option value="">Choose one</option>
            @for (name of view.names; track name) {
              <option [value]="name" [selected]="name === pair.in">{{ name }}</option>
            }
          </select>
        } @else {
          <input name="moneyIn" autocomplete="off" [value]="pair.in" (input)="set({ amount: { in: value($event), out: pair.out } })" />
        }
      </label>
      <label>
        Money out column
        @if (view) {
          <select name="moneyOut" (change)="set({ amount: { in: pair.in, out: value($event) } })">
            <option value="">Choose one</option>
            @for (name of view.names; track name) {
              <option [value]="name" [selected]="name === pair.out">{{ name }}</option>
            }
          </select>
        } @else {
          <input name="moneyOut" autocomplete="off" [value]="pair.out" (input)="set({ amount: { in: pair.in, out: value($event) } })" />
        }
      </label>
      } @else {
      <label>
        Amount column, money out with a minus sign
        @if (view) {
          <select name="amount" (change)="set({ amount: value($event) })">
            <option value="">Choose one</option>
            @for (name of view.names; track name) {
              <option [value]="name" [selected]="name === one()">{{ name }}</option>
            }
          </select>
        } @else {
          <input name="amount" autocomplete="off" [value]="one()" (input)="set({ amount: value($event) })" />
        }
      </label>
      }
    </div>
    @if (mixed()) {
      <p role="alert">Money out has a minus on some lines of this file and not on others, so the file will be refused.</p>
    }
    @if (read().length) {
      <table class="rows read">
        <caption class="muted">How the first rows are read. A year of two digits is read as 20yy.</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" class="amount">Money in (+) or out (−)</th>
          </tr>
        </thead>
        <tbody>
          @for (each of read(); track each.skip) {
            <tr>
              <td>{{ each.day }}</td>
              <td class="amount">{{ each.amount }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
    @if (view) {
      <fieldset>
        <legend>Details columns, joined in the order ticked</legend>
        @for (name of view.names; track name) {
          <label class="tick check">
            <input type="checkbox" [checked]="now.description.includes(name)" (change)="tick(name)" />
            {{ name }}
          </label>
        }
      </fieldset>
      <input type="hidden" name="description" [value]="now.description.join('\\n')" />
      <button type="button" (click)="chooser.value = ''; rows.set(null)">Write the headings instead</button>
    } @else {
      <label>
        Details columns, one on each line
        <textarea name="description" rows="3" [value]="now.description.join('\\n')" (input)="set({ description: value($event).split('\\n') })"></textarea>
      </label>
      <label>
        Rows above the headings
        <input name="skip" inputmode="numeric" [value]="now.skip" />
      </label>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-self: stretch;
      align-items: start;
      gap: var(--s3);
    }
    :host > label {
      width: min(24rem, 100%);
    }
    .pair,
    fieldset,
    .sample {
      align-self: stretch;
    }
    .read {
      width: min(24rem, 100%);
    }
    .sample {
      overflow-x: auto;
      white-space: nowrap;
    }
    p {
      margin: 0;
    }
    fieldset {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s2) var(--s4);
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      margin-bottom: var(--s2);
      color: var(--ink-2);
      font-size: var(--label);
    }
    label.tick {
      flex-direction: row;
      align-items: center;
      align-self: auto;
      color: var(--ink);
      font-size: var(--body);
    }
    .tick input {
      width: auto;
      min-height: 0;
    }
  `,
})
export class MappingFieldsComponent {
  readonly mapping = input<BankMapping>();
  protected readonly chosen = linkedSignal<BankMapping>(() => this.mapping() ?? { skip: 0, date: { column: '', format: 'DD/MM/YYYY' }, amount: '', description: [] });
  protected readonly rows = signal<readonly FileRow[] | null>(null);
  protected readonly at = signal(0);
  protected readonly unread = signal<'' | 'not-utf-8' | 'not-csv'>('');
  protected readonly shown = computed(() => {
    const rows = this.rows();
    if (!rows) return null;
    const at = this.at();
    const row = rows[at]!;
    return { row, first: headingRows(rows), sample: rows.slice(at + 1, at + 3), names: headings(row), line: isLine(row) };
  });
  protected readonly two = computed(() => {
    const { amount } = this.chosen();
    return typeof amount === 'string' ? null : amount;
  });
  protected readonly one = computed(() => {
    const { amount } = this.chosen();
    return typeof amount === 'string' ? amount : '';
  });
  protected readonly read = computed(() => {
    const rows = this.rows();
    return rows ? rowsRead(rows, this.at(), this.chosen()) : [];
  });
  protected readonly mixed = computed(() => {
    const rows = this.rows();
    return rows != null && signsMixed(rows, this.at(), this.chosen());
  });
  #other: BankMapping['amount'] | undefined;
  protected readonly widest = mostColumns;
  protected readonly size = largestFile / 1024;

  refusalOf(mapping: BankMapping): string | null {
    const rows = this.rows();
    return rows && unreadFile(rows, this.at(), mapping);
  }

  protected dateFormat(value: string): BankMapping['date']['format'] {
    return dateFormats.find((format) => format === value) ?? 'DD/MM/YYYY';
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected set(part: Partial<BankMapping>): void {
    this.chosen.update((now) => ({ ...now, ...part }));
  }

  protected columns(two: boolean): void {
    const left = this.chosen().amount;
    this.set({ amount: this.#other ?? (two ? { in: '', out: '' } : '') });
    this.#other = left;
  }

  protected tick(name: string): void {
    const { description } = this.chosen();
    this.set({ description: description.includes(name) ? description.filter((each) => each !== name) : [...description, name] });
  }

  protected headingsOn(skip: number): void {
    const at = this.rows()!.findIndex((row) => row.skip === skip);
    this.at.set(at);
    this.chosen.set(columnsAt(this.rows()!, at, this.chosen()));
    this.#other = undefined;
  }

  protected async choose(event: Event): Promise<void> {
    const chooser = event.target as HTMLInputElement;
    const file = chooser.files?.[0];
    if (!file) return;
    const bytes = file.size > largestFile ? null : await file.arrayBuffer().catch(() => null);
    const rows = bytes && fileRows(new Uint8Array(bytes));
    if (!rows) chooser.value = '';
    this.unread.set(rows ? '' : bytes && !isUtf8(new Uint8Array(bytes)) ? 'not-utf-8' : 'not-csv');
    this.rows.set(rows);
    if (rows) this.headingsOn(rows[headingAt(rows)]!.skip);
  }
}
