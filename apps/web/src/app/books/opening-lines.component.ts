import { Component, computed, input } from '@angular/core';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { OpeningLine } from './books-api.ts';
import { lineCount } from './opening-texts.ts';

@Component({
  selector: 'app-opening-lines',
  template: `
    <table class="rows" role="table">
      <caption class="muted">{{ caption() }}{{ count() }}</caption>
      <thead>
        <tr role="row">
          <th scope="col" role="columnheader" class="details">Account</th>
          <th scope="col" role="columnheader" class="amount">Debit</th>
          <th scope="col" role="columnheader" class="amount">Credit</th>
        </tr>
      </thead>
      <tbody>
        @for (line of shown(); track $index) {
          <tr role="row">
            <td class="details" role="cell">{{ line.code }} {{ names().get(line.code) }}</td>
            <td class="amount" role="cell">{{ line.debit }}</td>
            <td class="amount" role="cell">{{ line.credit }}</td>
          </tr>
        }
      </tbody>
    </table>
  `,
  styles: `
    .details {
      font-weight: 400;
    }
    @media (max-width: 700px) {
      thead,
      tbody {
        display: block;
      }
      tr {
        display: grid;
        grid-template-columns: 1fr 1fr;
        border-bottom: 1px solid var(--line);
      }
      tr > * {
        border-bottom: 0;
      }
      tr > .details {
        grid-column: 1 / -1;
      }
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
