import { Component, computed, input, model } from '@angular/core';
import { ColumnChooserComponent } from '../bank/column-chooser.component.ts';
import { headings, type FileRow } from '../bank/file-columns.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { Account } from './books-api.ts';
import { mostWords } from './chart-file.ts';
import { chosenAt, heldKey, type Entry, type Foreign, listed, matched, otherNames, readBalances, unknownCodes, type Choice, type Money } from './opening-file.ts';
import { typedAccounts } from './opening-typed.ts';
import { OpeningRateComponent } from './opening-rate.component.ts';
import { rateSaid, ratesAt, type RateSaid } from './opening-rates.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';

type Column = 'code' | 'name' | 'amount' | 'debit' | 'credit' | 'totalColumn';

const shown = 500;

@Component({
  selector: 'app-opening-columns',
  imports: [ColumnChooserComponent, OpeningRateComponent],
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
            {{ theirs }} {{ namedAs(theirs) }}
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
    @if (others().length) {
      <fieldset>
        <legend>Same code, another name: check these</legend>
        @for (other of others(); track other.theirs) {
          <label>
            {{ other.theirs }}: your file says {{ other.name }}, your chart says {{ other.ours }}
            <select (change)="match(other.theirs, value($event))">
              <option value="" [selected]="!matchOf(other.theirs)">Choose an account</option>
              @for (account of choices(); track account.code) {
                <option [value]="account.code" [selected]="matchOf(other.theirs) === account.code">{{ account.code }} {{ account.name }}</option>
              }
            </select>
          </label>
        }
      </fieldset>
    }
    @if (abroad().length) {
      <fieldset>
        <legend>Money in another currency</legend>
        <p class="muted">Your file holds what it was worth in {{ money().currency }}, and nothing is worked out from a rate.</p>
        @for (entry of abroad().slice(0, mostWords); track entry.row) {
          @if (!matchedAbove().has(entry.theirs)) {
            <label>
              Row {{ entry.row }}, {{ entry.theirs }} {{ entry.name }}: goes to
              <select (change)="match(entry.theirs, value($event))">
                @for (account of choices(); track account.code) {
                  <option [value]="account.code" [selected]="entry.code === account.code">{{ account.code }} {{ account.name }}</option>
                }
              </select>
            </label>
          } @else {
            <p>Row {{ entry.row }}, {{ entry.theirs }} {{ entry.name }}</p>
          }
          @if (entry.currency) {
            <label>
              This account holds {{ entry.currency }}. How much {{ entry.currency }} was in it on {{ day() }}?
              <input inputmode="decimal" [value]="heldOf(entry)" (input)="hold(entry, value($event))" />
            </label>
            @if (rated(entry); as said) {
              <app-opening-rate [said]="said" />
            }
          }
        }
      </fieldset>
    }
    @if (view.entries.length) {
      <div class="sample" tabindex="0" role="region" aria-label="Balances as read">
        <table class="rows stack" role="table">
          <caption class="muted">{{ view.entries.length }} read from the file</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">Row</th>
              <th role="columnheader" scope="col">In your file</th>
              <th role="columnheader" scope="col">Goes to</th>
              <th role="columnheader" scope="col" class="amount">Debit</th>
              <th role="columnheader" scope="col" class="amount">Credit</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            @for (balance of view.entries.slice(0, shown); track balance.row) {
              <tr role="row">
                <td role="cell" data-label="Row">{{ balance.row }}</td>
                <td role="cell">{{ balance.theirs }} {{ balance.name }}</td>
                <td role="cell" data-label="Goes to">{{ ours(balance.code) }}</td>
                <td role="cell" class="amount" data-label="Debit">{{ figure(balance.debit) }}</td>
                <td role="cell" class="amount" data-label="Credit">{{ figure(balance.credit) }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (view.entries.length > shown) {
        <p class="muted">{{ view.entries.length - shown }} more rows are not shown.</p>
      }
    }
    @for (sum of view.added; track sum.row) {
      <p class="muted">
        Rows {{ listed(sum.rows) }} are added together in {{ ours(sum.code) }}.
        @if (sum.abroad; as held) {
          Each is taken as {{ held.currency }}. If one of them held another currency, choose another account for it: two currencies are not added together.
        }
      </p>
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
      overflow: auto;
    }
  `,
})
export class OpeningColumnsComponent {
  readonly rows = input.required<readonly FileRow[]>();
  readonly accounts = input.required<readonly Account[]>();
  readonly money = input.required<Money>();
  readonly choice = model.required<Choice>();
  readonly foreign = input<Foreign>(new Map());
  readonly date = input('');
  readonly #rates = ratesAt(
    () => this.date(),
    () => [...new Set(this.foreign().values())],
  );
  protected readonly day = computed(() => (this.date() ? formatDay(this.date(), 0) : 'the day of these balances'));
  protected readonly abroad = computed(() => this.read().entries.filter((entry) => entry.currency || this.foreign().has(entry.theirs)));
  protected readonly mostWords = mostWords;
  protected readonly shown = shown;
  protected readonly columns = computed((): readonly { key: Column; label: string; none?: string }[] => [
    { key: 'code', label: 'Account code column' },
    { key: 'name', label: 'Account name column, if any', none: 'No name column' },
    ...(this.choice().sides
      ? ([
          { key: 'debit', label: 'Debit column' },
          { key: 'credit', label: 'Credit column' },
        ] as const)
      : ([{ key: 'amount', label: 'Amount column' }] as const)),
  ]);
  protected readonly names = computed(() => headings(this.rows()[this.choice().at]!));
  protected readonly unknown = computed(() => unknownCodes(this.rows(), this.choice(), this.accounts(), this.money()));
  protected readonly read = computed(() => readBalances(this.rows(), this.choice(), this.accounts(), this.money(), this.foreign()));
  protected readonly others = computed(() => otherNames(this.read().entries, this.accounts()));
  protected readonly matchedAbove = computed(() => new Set([...this.unknown(), ...this.others().map(({ theirs }) => theirs)]));
  protected readonly listed = listed;
  private readonly entries = computed(() => new Map(this.read().entries.map((entry) => [entry.theirs, entry])));
  private readonly named = computed(() => new Map(this.accounts().map(({ code, name }) => [code, name])));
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
    return this.entries().get(theirs)?.code ?? matched(theirs, this.choice());
  }

  protected ours(code: string): string {
    const name = this.named().get(code);
    return name ? `${code} ${name}` : code || 'Not chosen';
  }

  protected namedAs(theirs: string): string {
    return this.entries().get(theirs)?.name ?? '';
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

  protected heldOf(entry: Entry): string {
    return this.choice().held[heldKey(entry)] ?? '';
  }

  protected hold(entry: Entry, amount: string): void {
    this.choice.update((now) => ({ ...now, held: { ...now.held, [heldKey(entry)]: amount } }));
  }

  protected rated({ currency, amount, debit, credit }: Entry): RateSaid | null {
    if (!currency || !amount || debit <= 0n || credit) return null;
    return rateSaid(debit, amount, currency, this.#rates(), this.money(), 'in your file');
  }

  protected match(theirs: string, ours: string): void {
    this.choice.update((now) => ({ ...now, accounts: { ...now.accounts, [theirs]: ours } }));
  }
}
