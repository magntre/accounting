import { ChangeDetectorRef, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { unpaidPage, unpaidVisible, type UnpaidRow } from './account-view.ts';

@Component({
  selector: 'app-unpaid-list',
  imports: [RouterLink],
  host: { '(window:beforeprint)': 'print(true)', '(window:afterprint)': 'print(false)' },
  template: `
    <table class="rows moves" role="table" aria-label="GST on unpaid invoices and bills">
      <caption class="muted">The invoices and bills behind that figure. A minus amount is GST still to come back to you: on a bill, once it is paid; on an invoice, for a credit note not yet refunded or set off.</caption>
      <thead>
        <tr role="row">
          <th scope="col" role="columnheader" class="day">Date</th>
          <th scope="col" role="columnheader" class="details">Invoice or bill</th>
          <th scope="col" role="columnheader" class="amount">GST</th>
        </tr>
      </thead>
      <tbody>
        @for (row of visible().rows; track row.key) {
          <tr role="row">
            <td role="cell" class="day">{{ row.date }}</td>
            <td role="cell" class="details">
              <a [routerLink]="row.link">{{ row.name }}</a>
              <span class="muted paid">{{ row.party }}</span>
            </td>
            <td role="cell" class="amount">{{ row.amount }}</td>
          </tr>
        }
      </tbody>
    </table>
    @if (visible().more) {
      <p class="no-print"><button type="button" (click)="more()">Show more</button></p>
    }
  `,
  styleUrls: ['../reports/reports.css', './account.css'],
})
export class UnpaidListComponent {
  readonly rows = input.required<readonly UnpaidRow[]>();
  readonly #shown = signal(unpaidPage);
  readonly #printing = signal(false);
  protected readonly visible = computed(() => unpaidVisible(this.rows(), this.#shown(), this.#printing()));
  readonly #changes = inject(ChangeDetectorRef);

  protected print(printing: boolean): void {
    this.#printing.set(printing);
    this.#changes.detectChanges();
  }

  protected more(): void {
    this.#shown.update((count) => count + unpaidPage);
  }
}
