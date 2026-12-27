import { Component, computed, ElementRef, inject, Injector, input, output, signal, type WritableSignal } from '@angular/core';
import type { BillPaymentPlan } from '../../../../../libs/api/src/routes.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { BookingComponent } from '../bank/booking.component.ts';
import { movedWords } from '../moved-words.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import { taxed } from './approve-texts.ts';
import { RefundStore } from './paid-other-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-refund',
  imports: [BookingComponent, NoticeComponent, ChartLinkComponent],
  template: `
    @if (asking()) {
      @let accounts = store.accounts();
      <form (submit)="send($event)" aria-labelledby="refund">
        <h3 id="refund">Refund paid out</h3>
        @if (foreign()) {
          <p class="muted">For money that went back through a payment gateway in {{ currency() }}. It comes off the invoice at the invoice’s exchange rate and out of the gateway account at what that account holds it at; the difference is an exchange gain or loss. A refund in {{ currency() }} by bank transfer cannot be recorded yet.</p>
        } @else if (sent()) {
          <p class="muted">For an invoice from your invoicing system, record the refund here. If it went by bank transfer, code that bank line to the same account afterwards, not to this invoice.</p>
        } @else {
          <p class="muted">For money that went back through a payment gateway. If it left your bank account, open that line in Lines to code and choose this invoice instead.</p>
        }
        @if (accounts.kind === 'loading') {
          <p class="muted" role="status">Loading…</p>
        } @else if (accounts.kind === 'failed') {
          <app-notice wrong>The accounts could not be loaded.</app-notice>
          <div><button type="button" (click)="store.load()">Try again</button></div>
        } @else if (!accounts.accounts.length) {
          <app-notice>There is no gateway clearing account yet. Whoever runs the server gives an asset account that role.</app-notice>
        } @else {
          <label>
            Out of which account?
            <select name="account" (change)="write(store.account, $event); look()">
              <option value="" [selected]="!store.account()">Pick an account</option>
              @for (account of accounts.accounts; track account.code) {
                <option [value]="account.code" [selected]="account.code === store.account()">{{ account.label }}</option>
              }
            </select>
          </label>
          <label>
            Which day did it go back?
            <input name="date" type="date" [max]="now().today" [value]="store.date()" (input)="write(store.date, $event)" (change)="look()" />
          </label>
          <label>
            Amount paid back{{ foreign() ? ', ' + currency() : '' }}
            <input name="amount" class="amount" inputmode="decimal" autocomplete="off" [value]="store.amount()" (input)="write(store.amount, $event)" (change)="look()" />
          </label>
          <p class="muted">The invoice then owes that much less back, and the books take back the GST due on the money, dated that day.</p>
          <div class="preview" aria-live="polite">
            @let preview = store.preview();
            @if (preview.kind === 'asking') {
              <p class="muted" role="status">Working out what will be booked…</p>
            } @else if (preview.kind === 'recorded') {
              <app-notice>This refund is already recorded. Press Cancel and load the page again.</app-notice>
            } @else if (preview.kind === 'ready') {
              @let plan = preview.plan;
              <app-booking caption="What will be booked" [entry]="plan.entry" [decimals]="decimals()" />
              @if (plan.moved; as moved) {
                @for (words of movedWords(moved, plan.date); track $index) {
                  <p>{{ words }}</p>
                }
              } @else {
                <p class="muted">{{ booked(plan) }}</p>
              }
              @for (row of plan.tax; track $index) {
                <p class="muted">{{ gst(row, plan.dueDay) }}</p>
              }
              @for (each of plan.warnings; track $index) {
                <app-notice>{{ each }}</app-notice>
              }
            }
          </div>
          @if (store.stopped(); as stopped) {
            <app-notice wrong>{{ stopped.said }} <app-chart-link [said]="stopped.said" /></app-notice>
          }
        }
        <div>
          @if (accounts.kind === 'open' && accounts.accounts.length) {
            <button type="submit" class="go" (mousedown)="$event.preventDefault()" [disabled]="store.sending()" [attr.aria-disabled]="store.preview().kind === 'asking' || null">{{ openDay() ? 'Record it, booked on ' + openDay() : 'Record the refund' }}</button>
          }
          <button type="button" class="quiet" data-close [disabled]="store.sending()" (click)="ask(false)">Cancel</button>
        </div>
      </form>
    } @else {
      <button type="button" class="quiet" data-ask (click)="ask(true)">Record a refund</button>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    form {
      display: grid;
      gap: var(--s3);
      max-width: 34rem;
    }
    h3,
    p {
      margin: 0;
    }
    div {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s4);
      align-items: center;
    }
    button[aria-disabled='true'] {
      opacity: 0.6;
      cursor: progress;
    }
    .preview {
      display: grid;
      align-items: stretch;
      gap: var(--s2);
    }
  `,
})
export class RefundComponent {
  readonly invoice = input.required<string>();
  readonly owed = input.required<string>();
  readonly decimals = input.required<number>();
  readonly sent = input.required<boolean>();
  readonly currency = input.required<string>();
  readonly done = output();

  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new RefundStore(inject(API));
  protected readonly asking = signal(false);
  protected readonly now = computed(() => {
    const state = this.#session.state();
    const day = state.kind === 'signed-in' ? today(state.session.timeZone) : '';
    return { today: day, year: Number(day.slice(0, 4)) };
  });
  protected readonly openDay = computed(() => {
    const preview = this.store.preview();
    const day = this.store.stopped()?.openDay ?? (preview.kind === 'ready' ? preview.plan.moved?.bookedOn : undefined);
    return day ? formatDay(day, this.now().year) : '';
  });
  protected readonly home = computed(() => {
    const state = this.#session.state();
    return state.kind === 'signed-in' ? state.session.currency : '';
  });
  protected readonly foreign = computed(() => this.currency() !== this.home());
  protected readonly movedWords = movedWords;

  protected booked({ date }: BillPaymentPlan): string {
    return `Booked on ${formatDay(date, this.now().year)}.`;
  }

  protected gst(row: BillPaymentPlan['tax'][number], dueDay: string | undefined): string {
    const back = ({ amount, currency }: typeof row.net) => ({ amount: String(-BigInt(amount)), currency });
    const counted = dueDay ? `, counted on ${formatDay(dueDay, this.now().year)}` : '';
    const taken = taxed({ ...row, net: back(row.net), tax: back(row.tax) }, this.home(), this.decimals());
    return `${codeLabels[row.code] ?? row.code}: ${taken} taken back${counted}`;
  }

  protected look(): void {
    void this.store.look(this.invoice(), this.decimals(), this.now().year);
  }

  protected async ask(asking: boolean): Promise<void> {
    this.asking.set(asking);
    this.store.forget();
    if (asking) {
      this.store.date.set(this.now().today);
      this.store.amount.set(formatFigure(this.owed(), this.decimals()));
      await this.store.load();
      this.look();
    }
    focusAfterRender(this.#host.nativeElement, asking ? 'select, [data-close]' : '[data-ask]', this.#injector);
  }

  protected write(field: WritableSignal<string>, event: Event): void {
    field.set((event.target as HTMLInputElement | HTMLSelectElement).value);
    this.store.forget();
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    const before = this.openDay();
    if ((await this.store.send(this.invoice(), this.decimals(), this.now().year)) === 'done') return this.done.emit();
    if (this.openDay() && this.openDay() !== before) focusAfterRender(this.#host.nativeElement, '[data-close]', this.#injector);
  }
}
