import { Component, computed, inject, input, resource } from '@angular/core';
import { API, SESSION } from '../../services.ts';
import { WidgetFrameComponent } from './frame.component.ts';
import { owedRows, owedSide, type Side } from './owed-summary.ts';

const sides = {
  receivable: { key: 'owed-to-you', path: '/sales/invoices', label: 'Invoices', none: 'Nothing is owed to you.', unseen: 'You cannot see sales in these books.' },
  payable: { key: 'owed-by-you', path: '/purchases/bills', label: 'Bills', none: 'You owe nothing on bills.', unseen: 'You cannot see purchases in these books.' },
};

@Component({
  selector: 'app-owed-widget',
  imports: [WidgetFrameComponent],
  template: `
    <app-widget-frame [key]="words().key" [heading]="heading()" [link]="words()" what="what is owed" [loading]="owed.isLoading()" [failed]="!!owed.error()" (again)="owed.reload()">
      @if (owed.hasValue()) {
        @if (owed.value(); as rows) {
          @if (rows.length) {
            <ul [attr.aria-labelledby]="words().key + '-heading'">
              @for (row of rows; track row.currency) {
                <li>
                  <div>
                    <span>{{ row.count }}</span>
                    @if (row.late) {
                      <span class="detail wrong">{{ row.late }}</span>
                    }
                  </div>
                  <span class="balance">{{ row.owing }}</span>
                </li>
              }
            </ul>
          } @else {
            <p>{{ words().none }}</p>
          }
        } @else {
          <p>{{ words().unseen }}</p>
        }
      }
    </app-widget-frame>
  `,
  styleUrl: './rows.css',
  styles: `
    :host {
      display: grid;
    }
    .balance {
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
    .detail.wrong {
      color: var(--late);
    }
  `,
})
export class OwedWidgetComponent {
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly side = input.required<Side>();
  readonly heading = input.required<string>();
  protected readonly words = computed(() => sides[this.side()]);
  protected readonly owed = resource({
    params: () => this.side(),
    loader: async ({ params: side }) => {
      const state = await this.#session.load();
      if (state.kind !== 'signed-in') return null;
      const held = await owedSide(this.#api, side);
      return held && owedRows(held, side, state.session.currency);
    },
  });
}
