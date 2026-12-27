import { ChangeDetectorRef, Component, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Entry } from './return-view.ts';

const page = 200;

@Component({
  selector: 'app-return-entries',
  imports: [RouterLink],
  host: { '(window:beforeprint)': 'print(true)', '(window:afterprint)': 'print(false)' },
  template: `
    <table class="rows" role="table">
      <thead>
        <tr role="row">
          <th scope="col" role="columnheader" class="day">Date</th>
          <th scope="col" role="columnheader" class="details">What</th>
          <th scope="col" role="columnheader" class="amount">Amount</th>
        </tr>
      </thead>
      <tbody>
        @for (entry of entries().slice(0, whole() || printing() ? entries().length : shown()); track entry.id) {
          <tr role="row">
            <td role="cell" class="day">{{ entry.date }}</td>
            <td role="cell" class="details">
              @if (entry.line) {
                <a routerLink="/bank/lines" [queryParams]="entry.line">{{ entry.what }}</a>
              } @else {
                {{ entry.what }}
              }
              <span class="muted">{{ entry.kind }}</span>
              @if (entry.bill) {
                <a class="no-print" [routerLink]="['/purchases/bills', entry.bill]">I have the tax invoice for this bill</a>
              }
            </td>
            <td role="cell" class="amount">{{ entry.amount }}</td>
          </tr>
        }
      </tbody>
    </table>
    @if (entries().length > shown()) {
      <p class="no-print"><button type="button" (click)="more()">Show more entries</button></p>
    }
  `,
  styleUrl: '../reports/reports.css',
  styles: `
    tbody .details {
      font-weight: 400;
    }
    .details span,
    .details a {
      display: block;
    }
    @media screen and (max-width: 700px) {
      tr > .details {
        flex: 1 1 0;
      }
      tr > .amount {
        flex: 0 0 auto;
        padding-top: var(--s2);
      }
    }
  `,
})
export class ReturnEntriesComponent {
  readonly entries = input.required<readonly Entry[]>();
  readonly whole = input(false);
  protected readonly shown = signal(page);
  protected readonly printing = signal(false);
  readonly #changes = inject(ChangeDetectorRef);

  protected print(printing: boolean): void {
    this.printing.set(printing);
    this.#changes.detectChanges();
  }

  protected more(): void {
    this.shown.update((count) => count + page);
  }
}
