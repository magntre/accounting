import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { StatementRow } from './statement.ts';

@Component({
  selector: 'app-statement',
  imports: [RouterLink],
  template: `
    <table class="rows statement" [class.compared]="compared()" role="table">
      <caption class="muted">{{ caption() }}</caption>
      <thead>
        <tr role="row">
          <th scope="col" role="columnheader" class="details">Account</th>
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
            <td role="cell" class="amount">{{ row.amount }}</td>
            @if (compared()) {
              <td role="cell" class="amount">{{ row.earlier }}</td>
              <td role="cell" class="amount">{{ row.change }}</td>
            }
          </tr>
        }
      </tbody>
    </table>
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
  readonly headings = input.required<readonly [string, string]>();
  readonly lines = input.required<(account: string) => Record<string, string | null>>();
}
