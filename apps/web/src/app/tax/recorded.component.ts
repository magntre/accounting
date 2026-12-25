import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { recordView } from './filing-view.ts';
import type { TaxReturnRecord } from '../../../../../libs/api/src/routes.ts';

@Component({
  selector: 'app-recorded-returns',
  imports: [RouterLink],
  template: `
    <h2>Recorded returns</h2>
    @for (record of views(); track record.id) {
      <details>
        <summary>{{ record.period }}. {{ record.state }}.</summary>
        @if (record.reference) {
          <p>Reference: {{ record.reference }}</p>
        }
        @if (record.note) {
          <p>Note: {{ record.note }}</p>
        }
        @if (record.changeOnly) {
          <p>These figures are the change only.</p>
        }
        @if (record.boxes) {
          <p><a [routerLink]="['/tax/returns', record.id]" [attr.aria-label]="'Open this return, ' + record.period">Open this return</a></p>
          <table [attr.aria-label]="'Boxes, ' + record.period">
            <tbody>
              @for (box of record.boxes; track box.number) {
                <tr>
                  <th scope="row">{{ box.number }}</th>
                  <td>{{ box.label }}</td>
                  <td class="amount">{{ box.amount }}</td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="muted">No figures are kept here.</p>
        }
      </details>
    } @empty {
      <p class="muted">No return is recorded yet.</p>
    }
  `,
  styles: `
    :host {
      display: block;
      max-width: 48rem;
    }
    summary {
      cursor: pointer;
      padding: var(--s2) 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      border-bottom: 1px solid var(--line);
      padding: var(--s2) 0;
      text-align: start;
      vertical-align: top;
    }
    th {
      width: 2rem;
      font-weight: normal;
    }
    .amount {
      padding-inline-start: var(--s2);
      font-variant-numeric: tabular-nums;
      text-align: end;
    }
  `,
})
export class RecordedReturnsComponent {
  readonly returns = input.required<readonly TaxReturnRecord[]>();
  readonly decimals = input.required<number>();
  protected readonly views = computed(() => this.returns().map((record) => recordView(record, this.decimals())));
}
