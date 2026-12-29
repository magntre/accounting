import { Component, computed, input, model } from '@angular/core';
import { ColumnChooserComponent } from '../bank/column-chooser.component.ts';
import { headings, type FileRow } from '../bank/file-columns.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Account } from './books-api.ts';
import { mostWords } from './chart-file.ts';
import { chosenAt, matched, readBalances, unknownCodes, type Choice, type Money } from './opening-file.ts';
import { typedAccounts } from './opening-typed.ts';

type Column = 'code' | 'amount' | 'debit' | 'credit' | 'totalColumn';

const shown = 500;

@Component({
  selector: 'app-opening-columns',
  imports: [ColumnChooserComponent],
  template: `
    @let now = choice();
    @let view = read();
    <p>This file has its own headings. Say which columns to read.</p>
    <label>
      Amounts are in
      <select (change)="sides(value($event) === 'two')">
        <option value="two" [selected]="now.sides">A debit column and a credit column</option>
        <option value="one" [selected]="!now.sides">One column, with a minus on credits</option>
      </select>
    </label>
    <app-column-chooser [rows]="rows()" [at]="now.at" [columns]="columns()" [chosen]="now" (headingsOn)="headingsOn($event)" (picked)="set($event.key, $event.column)" />
    <fieldset>
      <legend>Total row</legend>
      <div class="pair">
        <label>
          Column
          <select (change)="set('totalColumn', value($event))">
            <option value="">No total row</option>
            @for (name of names(); track name) {
              <option [value]="name" [selected]="name === now.totalColumn">{{ name }}</option>
            }
          </select>
        </label>
        <label>
          The total row starts with
          <input #total [value]="now.totalText" (input)="marks(total.value)" />
        </label>
      </div>
      <p class="muted">A total row is not booked. The rows read must add up to it.</p>
    </fieldset>
    @if (unknown().length && unknown().length <= mostWords) {
      <fieldset>
        <legend>Codes that are not in the chart of accounts</legend>
        @for (theirs of unknown(); track theirs) {
          <label>
            {{ theirs }}
            <select (change)="match(theirs, value($event))">
              <option value="" [selected]="!matchOf(theirs)">Choose an account</option>
              @for (account of choices(); track account.code) {
                <option [value]="account.code" [selected]="matchOf(theirs) === account.code">{{ account.code }} {{ account.name }}</option>
              }
            </select>
          </label>
        }
      </fieldset>
    }
    @if (view.balances.length) {
      <div class="sample" tabindex="0" role="region" aria-label="Balances as read">
        <table class="rows">
          <caption class="muted">{{ view.balances.length }} read from the file</caption>
          <thead>
            <tr>
              <th scope="col">Row</th>
              <th scope="col">Code</th>
              <th scope="col" class="amount">Debit</th>
              <th scope="col" class="amount">Credit</th>
            </tr>
          </thead>
          <tbody>
            @for (balance of view.balances.slice(0, shown); track balance.row) {
              <tr>
                <td>{{ balance.row }}</td>
                <td>{{ balance.code || 'Not chosen' }}</td>
                <td class="amount">{{ figure(balance.debit) }}</td>
                <td class="amount">{{ figure(balance.credit) }}</td>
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
    .sample {
      max-height: 20rem;
      overflow: auto;
    }
  `,
})
export class OpeningColumnsComponent {
  readonly rows = input.required<readonly FileRow[]>();
  readonly accounts = input.required<readonly Account[]>();
  readonly money = input.required<Money>();
  readonly choice = model.required<Choice>();
  protected readonly mostWords = mostWords;
  protected readonly shown = shown;
  protected readonly columns = computed((): readonly { key: Column; label: string }[] => [
    { key: 'code', label: 'Account code column' },
    ...(this.choice().sides
      ? ([
          { key: 'debit', label: 'Debit column' },
          { key: 'credit', label: 'Credit column' },
        ] as const)
      : ([{ key: 'amount', label: 'Amount column' }] as const)),
  ]);
  protected readonly names = computed(() => headings(this.rows()[this.choice().at]!));
  protected readonly unknown = computed(() => unknownCodes(this.rows(), this.choice(), this.accounts(), this.money()));
  protected readonly read = computed(() => readBalances(this.rows(), this.choice(), this.accounts(), this.money()));
  protected readonly choices = computed(() => {
    const { held, earned } = typedAccounts(this.accounts());
    return [...held, ...earned];
  });

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  protected figure(minor: bigint): string {
    return minor === 0n ? '' : formatFigure(String(minor), this.money().decimals);
  }

  protected matchOf(theirs: string): string {
    return matched(theirs, this.choice());
  }

  protected headingsOn(at: number): void {
    this.choice.set(chosenAt(this.rows(), at, this.choice()));
  }

  protected sides(two: boolean): void {
    this.choice.update((now) => ({ ...now, sides: two }));
  }

  protected set(key: Column, name: string): void {
    this.choice.update((now) => ({ ...now, [key]: name, ...(key === 'totalColumn' && !name && { totalText: '' }) }));
  }

  protected marks(totalText: string): void {
    this.choice.update((now) => ({ ...now, totalText }));
  }

  protected match(theirs: string, ours: string): void {
    this.choice.update((now) => ({ ...now, accounts: { ...now.accounts, [theirs]: ours } }));
  }
}
