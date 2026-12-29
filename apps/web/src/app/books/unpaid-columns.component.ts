import { Component, computed, input, output } from '@angular/core';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { ColumnChooserComponent } from '../bank/column-chooser.component.ts';
import { headings, type FileRow } from '../bank/file-columns.ts';
import type { JournalChoices } from '../journals/journals-api.ts';
import { orderWays } from './date-order.ts';
import type { Money } from './opening-file.ts';
import { answered, asksHeld, forKind, itemsAt, mostSent, named, orderAsked, picked, readItems, unheld, type ColumnKey, type Held, type Item, type ItemChange, type ItemChoice, type Order } from './unpaid-file.ts';
import { typedChoices } from './unpaid-typed.ts';

@Component({
  selector: 'app-unpaid-columns',
  imports: [ColumnChooserComponent],
  template: `
    @let now = choice();
    @let view = read();
    <p>This file has its own headings. Say what it lists and which columns to read.</p>
    <label>
      It lists
      <select (change)="lists(value($event))">
        <option value="invoice" [selected]="now.kind === 'invoice'">Invoices you sent</option>
        <option value="bill" [selected]="now.kind === 'bill'">Bills you received</option>
      </select>
    </label>
    <app-column-chooser [rows]="rows()" [at]="now.at" [columns]="columns()" [chosen]="now" (headingsOn)="headingsOn($event)" (picked)="set($event.key, $event.column)" />
    <fieldset>
      <legend>Total row</legend>
      <div class="pair">
        <label>
          Column
          <select (change)="totalColumned(value($event))">
            <option value="">No total row</option>
            @for (name of names(); track name) {
              <option [value]="name" [selected]="name === now.totalColumn">{{ name }}</option>
            }
          </select>
        </label>
        <label>
          The total row starts with
          <input [value]="now.totalText" (input)="marked(value($event))" />
        </label>
      </div>
      <p class="muted">A total row is not saved. The rows read must add up to it.</p>
    </fieldset>
    @if (asked(); as dates) {
      <fieldset>
        <legend>How are the dates written?</legend>
        @for (each of dates.ways; track each.order) {
          <label class="tick check">
            <input type="radio" name="order" [checked]="now.order === each.order" (change)="ordered(each.order)" />
            {{ dates.written }} is {{ each.day }}
          </label>
        }
      </fieldset>
    }
    <label>
      {{ now.kind === 'invoice' ? 'Income account for all of them' : 'Expense account for all of them' }}
      <select (change)="accounted(value($event))">
        <option value="">Choose one</option>
        @for (account of codes().accounts; track account.code) {
          <option [value]="account.code" [selected]="account.code === now.account">{{ account.code }} {{ account.name }}</option>
        }
      </select>
    </label>
    @if (codes().registered) {
      <label>
        GST code to start each with
        <select (change)="started(value($event))">
          <option value="">Choose one</option>
          @for (tax of codes().taxCodes; track tax.code) {
            <option [value]="tax.code" [selected]="tax.code === now.code">{{ tax.label }}</option>
          }
        </select>
      </label>
      <p class="muted">Change it below for any that differ, such as {{ now.kind === 'invoice' ? 'a sale overseas' : 'a bill from overseas' }}.</p>
    } @else {
      <p class="muted">You are not registered for GST, so no GST is read.</p>
    }
    @if (waiting().length) {
      <div class="bar">
        <span>Do you hold the tax invoice for each bill?</span>
        <button type="button" class="quiet" (click)="holdAll('held')">Yes, for all of these</button>
        <button type="button" class="quiet" (click)="holdAll('not_held')">No, for all of these</button>
      </div>
    }
    @if (view.items.length) {
      <div class="sample" tabindex="0" role="region" [attr.aria-label]="now.kind === 'invoice' ? 'Invoices as read' : 'Bills as read'">
        <table class="rows stack" role="table">
          <caption class="muted">{{ view.items.length }} read from the file, {{ figure(view.sum) }} {{ money().currency }} in all</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">Number</th>
              <th role="columnheader" scope="col">{{ now.kind === 'invoice' ? 'Customer' : 'Supplier' }}</th>
              <th role="columnheader" scope="col">Date</th>
              <th role="columnheader" scope="col">Due</th>
              <th role="columnheader" scope="col" class="money">Unpaid</th>
              @if (codes().registered) {
                <th role="columnheader" scope="col" class="money">GST</th>
                <th role="columnheader" scope="col">GST code</th>
              }
              @if (now.kind === 'bill' && codes().registered) {
                <th role="columnheader" scope="col">Tax invoice held?</th>
              }
            </tr>
          </thead>
          <tbody role="rowgroup">
            @for (item of view.items.slice(0, mostSent); track item.key) {
              <tr role="row">
                <th role="rowheader" scope="row">
                  {{ item.number }}
                  @if (item.gross < 0) {
                    <span class="muted">A credit</span>
                  }
                </th>
                <td role="cell">{{ item.party }}</td>
                <td role="cell" data-label="Date">{{ day(item.date) }}</td>
                <td role="cell" data-label="Due">{{ day(item.due) }}</td>
                <td role="cell" class="money" data-label="Unpaid">{{ figure(item.gross) }}</td>
                @if (codes().registered) {
                  <td role="cell" class="money" data-label="GST">{{ figure(item.tax) }}</td>
                  <td role="cell" data-label="GST code">
                    <select [attr.aria-label]="'GST code for ' + named(item)" (change)="coded(item, value($event))">
                      <option value="">Choose one</option>
                      @for (tax of codes().taxCodes; track tax.code) {
                        <option [value]="tax.code" [selected]="tax.code === item.code">{{ tax.label }}</option>
                      }
                    </select>
                  </td>
                }
                @if (now.kind === 'bill' && codes().registered) {
                  <td role="cell" data-label="Tax invoice held?">
                    @if (held(item)) {
                      <select [attr.aria-label]="'Tax invoice held for ' + named(item)" (change)="hold(item, value($event))">
                        <option value="" [selected]="!item.held">Choose one</option>
                        <option value="held" [selected]="item.held === 'held'">Yes</option>
                        <option value="not_held" [selected]="item.held === 'not_held'">No</option>
                      </select>
                    }
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
    @if (view.totals.length === 1) {
      <p class="muted">Total row: row {{ view.totals[0] }}.</p>
    }
    @if (view.left.length) {
      <p class="muted">Left out, with no amount: {{ view.left.length === 1 ? 'row' : 'rows' }} {{ view.left.join(', ') }}.</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      align-self: stretch;
    }
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      min-width: 0;
    }
    select,
    input {
      max-width: 100%;
    }
    label {
      min-width: 0;
    }
    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
    }
    .sample {
      max-height: 30rem;
      overflow: auto;
    }
    @media (max-width: 700px) {
      .sample {
        max-height: none;
      }
    }
    .money {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    th[scope='row'] {
      color: var(--ink);
      font-size: var(--body);
      text-align: left;
      font-weight: var(--strong);
    }
  `,
})
export class UnpaidColumnsComponent {
  readonly rows = input.required<readonly FileRow[]>();
  readonly choice = input.required<ItemChoice>();
  readonly offered = input.required<JournalChoices>();
  readonly money = input.required<Money>();
  readonly choiceChange = output<ItemChange>();
  protected readonly mostSent = mostSent;
  protected readonly named = named;
  protected readonly codes = computed(() => typedChoices(this.choice().kind, this.offered()));
  protected readonly names = computed(() => headings(this.rows()[this.choice().at]!));
  protected readonly read = computed(() => readItems(this.rows(), this.choice(), this.money()));
  protected readonly waiting = computed(() => (this.codes().registered ? unheld(this.read().items, this.choice()) : []));
  protected readonly columns = computed((): readonly { key: ColumnKey; label: string; none?: string }[] => [
    { key: 'number', label: 'Number column' },
    { key: 'party', label: this.choice().kind === 'invoice' ? 'Customer column' : 'Supplier column' },
    { key: 'date', label: 'Date column' },
    { key: 'due', label: 'Due date column, if any', none: 'No due date column' },
    { key: 'gross', label: 'Column with the amount still unpaid, GST included' },
    ...(this.codes().registered ? [{ key: 'tax' as const, label: 'Column with the GST in that amount', none: 'No GST column' }] : []),
  ]);
  protected readonly asked = computed(() => {
    const written = orderAsked(this.rows(), this.choice());
    return written ? { written, ways: orderWays(written) } : undefined;
  });

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  protected figure(minor: bigint): string {
    return formatFigure(String(minor), this.money().decimals);
  }

  protected day(date: string): string {
    return date ? formatDay(date, 0) : '';
  }

  protected held(item: Item): boolean {
    return asksHeld(this.choice(), item);
  }

  #change(change: Partial<ItemChoice>): void {
    this.choiceChange.emit((now) => ({ ...now, ...change }));
  }

  protected lists(kind: string): void {
    this.choiceChange.emit((now) => forKind(now, kind === 'bill' ? 'bill' : 'invoice'));
  }

  protected headingsOn(at: number): void {
    const rows = this.rows();
    this.choiceChange.emit((now) => itemsAt(rows, at, now));
  }

  protected set(key: ColumnKey, column: string): void {
    this.choiceChange.emit((now) => picked(now, key, column));
  }

  protected totalColumned(totalColumn: string): void {
    this.choiceChange.emit((now) => ({ ...now, totalColumn, totalText: totalColumn ? now.totalText : '' }));
  }

  protected marked(totalText: string): void {
    this.choiceChange.emit((now) => ({ ...now, totalText: now.totalColumn ? totalText : '' }));
  }

  protected ordered(order: Order): void {
    this.#change({ order });
  }

  protected accounted(account: string): void {
    this.#change({ account });
  }

  protected started(code: string): void {
    this.#change({ code, codes: {} });
  }

  protected coded(item: Item, code: string): void {
    this.choiceChange.emit((now) => ({ ...now, codes: { ...now.codes, [item.key]: code } }));
  }

  protected hold(item: Item, held: string): void {
    this.choiceChange.emit((now) => answered(now, [item.key], held));
  }

  protected holdAll(held: Held): void {
    const [rows, money] = [this.rows(), this.money()];
    this.choiceChange.emit((now) => answered(now, unheld(readItems(rows, now, money).items, now).map(({ key }) => key), held));
  }
}
