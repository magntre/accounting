import { Component, inject, input, resource } from '@angular/core';
import { ApiError } from '../../../../../../libs/web/src/api.ts';
import { profitAndLoss } from '../../reports/reports-api.ts';
import { API } from '../../services.ts';
import { WidgetFrameComponent } from './frame.component.ts';
import { profitSummary } from './profit-summary.ts';

@Component({
  selector: 'app-profit-widget',
  imports: [WidgetFrameComponent],
  template: `
    <app-widget-frame key="profit" [heading]="heading()" [link]="{ path: '/reports/profit', label: 'Profit and loss' }" what="the profit" [loading]="profit.isLoading()" [failed]="!!profit.error()" (again)="profit.reload()">
      @if (profit.hasValue()) {
        @if (profit.value(); as shown) {
          <p class="muted">{{ shown.period }}</p>
          @for (note of shown.notes; track note) {
            <p>{{ note }}</p>
          }
          @if (shown.rows.length) {
            <table class="rows" aria-labelledby="profit-heading">
              <thead>
                <tr>
                  <th scope="col">Figure</th>
                  <th scope="col" class="amount">This period</th>
                </tr>
              </thead>
              <tbody>
                @for (row of shown.rows; track row.label) {
                  <tr>
                    <th scope="row">{{ row.label }}</th>
                    <td class="amount">{{ row.amount }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p>Nothing is booked in this period.</p>
          }
        } @else {
          <p>The books have no balance date yet, so the current financial year is not known.</p>
        }
      }
    </app-widget-frame>
  `,
  styles: `
    :host {
      display: grid;
    }
  `,
})
export class ProfitWidgetComponent {
  readonly #api = inject(API);
  readonly heading = input.required<string>();
  protected readonly profit = resource({
    loader: () =>
      profitAndLoss(this.#api, { from: '', to: '', compare: false }).then(profitSummary, (error: unknown) => {
        if (error instanceof ApiError && error.details.some(({ code }) => code === 'no_balance_date')) return null;
        throw error;
      }),
  });
}
