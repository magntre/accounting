import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { pagedList } from '../paged-list.ts';
import { ages, owedVisible, type OwedTable } from './owed-view.ts';

@Component({
  selector: 'app-owed-table',
  imports: [RouterLink],
  host: { '(window:beforeprint)': 'list.print(true)', '(window:afterprint)': 'list.print(false)' },
  template: `
    @if (table().totals; as totals) {
      <table class="rows" role="table">
        <caption class="muted">{{ table().caption }}</caption>
        <thead>
          <tr role="row">
            <th scope="col" role="columnheader" class="details">Name and document</th>
            @for (age of ages; track age.key) {
              <th scope="col" role="columnheader" class="amount age">{{ age.label }}</th>
            }
            <th scope="col" role="columnheader" class="amount">Owing</th>
          </tr>
        </thead>
        @for (contact of visible().contacts; track contact.name) {
          <tbody>
            <tr role="row" class="contact">
              <th scope="rowgroup" role="rowheader" class="details">
                {{ contact.name }}
                @if (statementAt(); as date) {
                  <a class="no-print" routerLink="/reports/customer-statement" [queryParams]="{ date }" [fragment]="contact.name">Statement</a>
                }
              </th>
              @for (amount of contact.ages; track $index) {
                <td role="cell" class="amount age">{{ amount }}</td>
              }
              <td role="cell" class="amount">{{ contact.owing }}</td>
            </tr>
            @for (document of contact.documents; track document.id) {
              <tr role="row">
                <td role="cell" class="details">
                  {{ document.number }}
                  <span class="muted">{{ document.when }}</span>
                  @if (document.part) {
                    <span class="muted">{{ document.part }}</span>
                  }
                  @if (document.unbooked) {
                    <span class="wrong">{{ document.unbooked }}</span>
                  }
                </td>
                @for (amount of document.ages; track $index) {
                  <td role="cell" class="amount age">{{ amount }}</td>
                }
                <td role="cell" class="amount">{{ document.owing }}</td>
              </tr>
            }
          </tbody>
        }
        <tfoot>
          <tr role="row">
            <th scope="row" role="rowheader" class="details">Total</th>
            @for (amount of totals.ages; track $index) {
              <td role="cell" class="amount age">{{ amount }}</td>
            }
            <td role="cell" class="amount">{{ totals.owing }}</td>
          </tr>
        </tfoot>
      </table>
      <dl class="by-age">
        @for (age of ages; track age.key) {
          @if (totals.ages[$index]) {
            <dt>{{ age.label }}</dt>
            <dd class="amount">{{ totals.ages[$index] }}</dd>
          }
        }
      </dl>
      @if (visible().more) {
        <p class="no-print"><button type="button" (click)="list.more()">Show more</button> <span class="muted">{{ visible().more }}</span></p>
      }
    }
  `,
  styleUrls: ['./reports.css', './owed.css'],
})
export class OwedTableComponent {
  protected readonly list = pagedList();
  readonly table = input.required<OwedTable>();
  readonly statementAt = input('');
  protected readonly ages = ages;
  protected readonly visible = computed(() => owedVisible(this.table().contacts, this.list.shown(), this.list.printing()));
}
