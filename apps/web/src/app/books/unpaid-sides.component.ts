import { Component, input } from '@angular/core';
import type { OpeningItems } from './books-api.ts';
import { sideRows, sideWords } from './unpaid-texts.ts';

@Component({
  selector: 'app-unpaid-sides',
  template: `
    <table class="rows fit">
      <caption class="muted">{{ caption() }}</caption>
      <thead>
        <tr>
          <th scope="col"></th>
          <th scope="col" class="money">{{ heading() }}</th>
          <th scope="col" class="money">Opening balances</th>
          <th scope="col" class="money">Difference</th>
        </tr>
      </thead>
      <tbody>
        @for (row of sideRows({ sides: sides() }, decimals()); track row.name) {
          <tr>
            <th scope="row" class="holds-names">{{ row.name }}</th>
            <td class="money">{{ row.file }}</td>
            <td class="money">{{ row.opening }}</td>
            <td class="money">{{ row.difference }}</td>
          </tr>
        }
      </tbody>
    </table>
    @for (words of sideWords({ sides: sides(), savable: savable() }, decimals()); track words) {
      <p>{{ words }}</p>
    }
  `,
  styles: `
    p {
      margin-top: var(--s2);
    }
    .money {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class UnpaidSidesComponent {
  readonly sides = input.required<OpeningItems['sides']>();
  readonly decimals = input.required<number>();
  readonly caption = input.required<string>();
  readonly heading = input.required<string>();
  readonly savable = input.required<boolean>();
  protected readonly sideRows = sideRows;
  protected readonly sideWords = sideWords;
}
