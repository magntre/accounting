import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { OpeningItems } from './books-api.ts';
import { oneTotalWords, sideRows, sideWords } from './unpaid-texts.ts';

@Component({
  selector: 'app-unpaid-sides',
  imports: [RouterLink],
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
    @let oneTotal = oneTotalWords({ sides: sides() }, decimals());
    @for (words of oneTotal; track words) {
      <p>{{ words }}</p>
    }
    @if (oneTotal.length) {
      <p><a routerLink="/settings/opening/correct">Correct the opening balances</a></p>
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
  protected readonly oneTotalWords = oneTotalWords;
}
