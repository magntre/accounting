import { Component, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { BookingComponent } from '../bank/booking.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { AddExchangeComponent } from '../books/add-exchange.component.ts';
import { pointsToExchange } from '../missing-role-texts.ts';
import { exchangeText } from '../bank/coding-texts.ts';
import { today } from '../reports/report-texts.ts';
import { SESSION } from '../services.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import { owedInBooks, taxed, warned, type Preview } from './approve-texts.ts';
import type { BillPlan } from './drafts-api.ts';

@Component({
  selector: 'app-preview',
  imports: [AddExchangeComponent, BookingComponent, ChartLinkComponent, RouterLink],
  host: { 'aria-live': 'polite' },
  template: `
    @let now = preview();
    @switch (now.kind) {
      @case ('asking') {
        <p class="muted" role="status">Working out what will be booked…</p>
      }
      @case ('ready') {
        @let plan = now.plan;
        @if (owed(plan); as words) {
          <p>{{ words }}</p>
        }
        <app-booking caption="What will be booked" [entry]="plan.entry" [decimals]="decimals()" />
        <p class="muted">{{ booked(plan) }}</p>
        @if (plan.rate; as rate) {
          <p class="muted">{{ rateText(rate) }}</p>
        }
        @for (each of plan.tax; track $index) {
          <p class="muted">{{ label(each.code) }}: {{ sum(each) }}</p>
        }
        @for (found of refused() ? [] : warnings(plan); track $index) {
          <p>
            {{ found.text }}
            @if (found.bill) {
              <a [routerLink]="['/purchases/bills', found.bill]">Open that bill</a>
            }
            @if (found.invoice) {
              <a [routerLink]="['/sales/invoices', found.invoice]">Open that invoice</a>
            }
          </p>
        }
      }
      @case ('refused') {
        @if (!refused()) {
          <p>This cannot be approved yet.</p>
          @for (sentence of now.said; track sentence) {
            <p class="muted">{{ sentence }}</p>
          }
          <app-chart-link [said]="now.said" />
          @if (needsExchange(now.said)) {
            <app-add-exchange (added)="again.emit()" />
          }
        }
      }
      @case ('changed') {
        <p>This draft has changed since you opened it.</p>
        <button type="button" (click)="stale.emit()">Look again</button>
      }
      @case ('failed') {
        <p>
          We could not work out what will be booked.
          @if (now.reference) {
            Reference: {{ now.reference }}
          }
        </p>
        <button type="button" (click)="again.emit()">Try again</button>
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--s2);
      justify-items: start;
      justify-self: stretch;
    }
    app-booking {
      justify-self: stretch;
    }
    p {
      margin: 0;
    }
  `,
})
export class PreviewComponent {
  protected readonly needsExchange = pointsToExchange;
  readonly selling = input(false);
  readonly preview = input.required<Preview>();
  readonly currency = input.required<string | null>();
  readonly refused = input.required<boolean>();
  readonly again = output();
  readonly stale = output();
  readonly #session = inject(SESSION);
  protected readonly warnings = (plan: BillPlan) => warned(plan.warnings);

  #books() {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session : { currency: '', decimals: 2, timeZone: 'UTC' };
  }

  #year(): number {
    return Number(today(this.#books().timeZone).slice(0, 4));
  }

  protected decimals(): number {
    return this.#books().decimals;
  }

  protected owed(plan: BillPlan): string {
    return owedInBooks(plan, this.decimals());
  }

  protected sum(tax: BillPlan['tax'][number]): string {
    return taxed(tax, this.#books().currency, this.decimals());
  }

  protected booked({ date, dueDate, contact, moved }: BillPlan): string {
    const due = dueDate === null ? '' : `, due ${formatDay(dueDate, this.#year())}`;
    const added = contact.id === null ? ', who is added to contacts' : '';
    const party = this.selling() ? 'Customer' : 'Supplier';
    return `Booked on ${formatDay(moved?.bookedOn ?? date, this.#year())}${due}. ${party} ${contact.name}${added}.`;
  }

  protected rateText(rate: NonNullable<BillPlan['rate']>): string {
    const home = this.#books().currency;
    return exchangeText(rate, this.currency() ?? home, home, this.#year());
  }

  protected label(code: string): string {
    return codeLabels[code] ?? code;
  }
}
