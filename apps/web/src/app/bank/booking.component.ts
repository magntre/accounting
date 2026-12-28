import { Component, computed, input } from '@angular/core';
import type { EntryLineView } from '../../../../../libs/api/src/routes.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';

@Component({
  selector: 'app-booking',
  template: `
    <table class="rows fit">
      <caption class="muted">{{ caption() }}</caption>
      <thead>
        <tr>
          <th scope="col">Account</th>
          @if (mixed()) {
            <th scope="col">Currency</th>
          }
          <th scope="col" class="amount">Debit</th>
          <th scope="col" class="amount">Credit</th>
        </tr>
      </thead>
      <tbody>
        @for (each of entry(); track $index) {
          <tr>
            <td class="holds-names">{{ each.code }} {{ each.name }}</td>
            @if (mixed()) {
              <td>{{ each.amount.currency }}</td>
            }
            <td class="amount">{{ each.side === 'debit' ? money(each.amount.amount) : '' }}</td>
            <td class="amount">{{ each.side === 'credit' ? money(each.amount.amount) : '' }}</td>
          </tr>
        }
      </tbody>
    </table>
  `,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class BookingComponent {
  readonly caption = input.required<string>();
  readonly entry = input.required<readonly EntryLineView[]>();
  readonly decimals = input.required<number>();

  protected readonly mixed = computed(() => new Set(this.entry().map((each) => each.amount.currency)).size > 1);

  protected money(amount: string): string {
    return formatFigure(amount, this.decimals());
  }
}
