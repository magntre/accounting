import { Component, input } from '@angular/core';
import type { BankMapping } from './accounts-api.ts';

@Component({
  selector: 'app-mapping-fields',
  template: `
    @let now = mapping();
    <p class="muted">Write each heading as the bank’s CSV export has it.</p>
    <label>
      Date column
      <input name="date" autocomplete="off" [value]="now?.date?.column ?? ''" />
    </label>
    <label>
      Dates are written
      <select name="format">
        <option value="DD/MM/YYYY" [selected]="now?.date?.format !== 'YYYY-MM-DD'">DD/MM/YYYY</option>
        <option value="YYYY-MM-DD" [selected]="now?.date?.format === 'YYYY-MM-DD'">YYYY-MM-DD</option>
      </select>
    </label>
    <label>
      Amount column, money out with a minus sign
      <input name="amount" autocomplete="off" [value]="now?.amount ?? ''" />
    </label>
    <label>
      Details columns, one on each line
      <textarea name="description" rows="3" [value]="now?.description?.join('\n') ?? ''"></textarea>
    </label>
    <label>
      Rows above the headings
      <input name="skip" inputmode="numeric" [value]="now?.skip ?? 0" />
    </label>
  `,
  styles: `
    :host {
      display: contents;
    }
    label {
      align-self: stretch;
    }
  `,
})
export class MappingFieldsComponent {
  readonly mapping = input<BankMapping>();
}
