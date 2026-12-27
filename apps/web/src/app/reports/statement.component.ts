import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { StatementRow } from './statement.ts';

@Component({
  selector: 'app-statement',
  imports: [RouterLink],
  template: `
    <div [class.wide]="months().length > 0" [attr.tabindex]="months().length ? 0 : null" [attr.role]="months().length ? 'region' : null" [attr.aria-label]="months().length ? 'Figures for each month' : null">
      <table class="rows statement" [class.compared]="compared()" [class.monthly]="months().length > 0" role="table">
        <caption class="muted">{{ caption() }}</caption>
        <thead>
          <tr role="row">
            <th scope="col" role="columnheader" class="details">Account</th>
            @for (month of months(); track $index) {
              <th scope="col" role="columnheader" class="amount">{{ month }}</th>
            }
            <th scope="col" role="columnheader" class="amount">{{ headings()[0] }}</th>
            @if (compared()) {
              <th scope="col" role="columnheader" class="amount">{{ headings()[1] }}</th>
              <th scope="col" role="columnheader" class="amount">Change</th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track $index) {
            <tr role="row" [class]="'row-' + row.kind">
              <td role="cell" class="details">
                @if (row.code) {
                  <a routerLink="/reports/account-lines" [queryParams]="lines()(row.code)">{{ row.name }}</a>
                } @else {
                  {{ row.name }}
                }
              </td>
              @for (month of months(); track $index) {
                <td role="cell" class="amount">{{ row.months[$index] }}</td>
              }
              <td role="cell" class="amount">{{ row.amount }}</td>
              @if (compared()) {
                <td role="cell" class="amount">{{ row.earlier }}</td>
                <td role="cell" class="amount">{{ row.change }}</td>
              }
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styleUrl: './reports.css',
  styles: `
    .row-section,
    .row-total,
    .row-result {
      font-weight: var(--strong);
    }
    .row-line .details,
    .row-account .details {
      font-weight: 400;
    }
    .row-account .details {
      padding-inline-start: var(--s6);
    }
    .wide {
      overflow-x: auto;
    }
    .monthly th,
    .monthly td {
      white-space: nowrap;
      padding-inline: var(--s1);
    }
    .monthly .details {
      min-width: 9rem;
      white-space: normal;
      position: sticky;
      inset-inline-start: 0;
      background: var(--face);
    }
    @media screen {
      .monthly tbody tr:hover .details,
      .monthly tbody tr:focus-within .details {
        background: var(--act-pale);
        box-shadow: inset var(--mark) 0 0 var(--act);
      }
    }
    @media screen and (max-width: 700px) {
      .statement.monthly thead {
        display: table-header-group;
      }
      .statement.monthly tbody {
        display: table-row-group;
      }
      .statement.monthly tr {
        display: table-row;
      }
      .statement.monthly tr > * {
        border-bottom: 1px solid var(--line);
      }
    }
    @page wide {
      size: A4 landscape;
    }
    @media print {
      .wide {
        overflow: visible;
        page: wide;
      }
      .monthly th,
      .monthly td {
        font-size: 0.65rem;
      }
      .monthly .details {
        min-width: 7rem;
      }
    }
    @media screen and (max-width: 700px) {
      .statement tr > .details {
        flex: 1 1 0;
      }
      .statement tr > .amount {
        flex: 0 0 auto;
        padding-top: var(--s2);
      }
      .statement.compared tr > .details {
        flex-basis: 100%;
      }
      .statement.compared tr > .amount {
        flex: 1 0 33%;
        padding-top: 0;
      }
    }
  `,
})
export class StatementComponent {
  readonly rows = input.required<StatementRow[]>();
  readonly caption = input.required<string>();
  readonly compared = input.required<boolean>();
  readonly months = input<string[]>([]);
  readonly headings = input.required<readonly [string, string]>();
  readonly lines = input.required<(account: string) => Record<string, string | null>>();
}
