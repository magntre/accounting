import { Component, computed, input } from '@angular/core';
import { formatFigure } from '../format.ts';
import type { OpeningLine } from './books-api.ts';
import { lineCount } from './opening-texts.ts';

@Component({
  selector: 'app-opening-lines',
  template: `
    <table class="rows">
      <caption class="muted">{{ caption() }}{{ count() }}</caption>
      <thead>
        <tr>
          <th scope="col">Account</th>
          <th scope="col" class="amount">Debit</th>
          <th scope="col" class="amount">Credit</th>
        </tr>
      </thead>
      <tbody>
        @for (line of shown(); track $index) {
          <tr>
            <td class="details">{{ line.code }} {{ names().get(line.code) }}</td>
            <td class="amount">{{ line.debit }}</td>
            <td class="amount">{{ line.credit }}</td>
          </tr>
        }
      </tbody>
    </table>
  `,
  styles: `
    .details {
      font-weight: 400;
    }
  `,
})
export class OpeningLinesComponent {
  readonly lines = input.required<readonly OpeningLine[]>();
  readonly names = input.required<ReadonlyMap<string, string>>();
  readonly decimals = input.required<number>();
  readonly caption = input('');
  protected readonly count = computed(() => lineCount(this.lines()));
  protected readonly shown = computed(() =>
    this.lines().map(({ code, side, amount }) => {
      const figure = formatFigure(amount.amount, this.decimals());
      return { code, debit: side === 'debit' ? figure : '', credit: side === 'credit' ? figure : '' };
    }),
  );
}
