import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { shownNote } from '../list-page.ts';
import { pagedList } from '../paged-list.ts';
import type { Entry } from './return-view.ts';

@Component({
  selector: 'app-return-entries',
  imports: [RouterLink],
  host: { '(window:beforeprint)': 'list.print(true)', '(window:afterprint)': 'list.print(false)' },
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
        @for (entry of entries().slice(0, whole() || list.printing() ? entries().length : list.shown()); track entry.id) {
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
    @if (entries().length > list.shown()) {
      <p class="no-print">
        <button type="button" (click)="list.more()">Show more entries</button>
        @if (counts()) {
          <span class="muted">{{ note() }}</span>
        }
      </p>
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
  protected readonly list = pagedList();
  readonly entries = input.required<readonly Entry[]>();
  readonly whole = input(false);
  readonly counts = input('');
  protected readonly note = computed(() => shownNote(this.list.shown(), this.entries().length, this.counts()));
}
