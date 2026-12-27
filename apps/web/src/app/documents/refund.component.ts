import { Component, computed, ElementRef, inject, Injector, input, output, signal, type WritableSignal } from '@angular/core';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { RefundStore } from './paid-other-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-refund',
  imports: [NoticeComponent, ChartLinkComponent],
  template: `
    @if (asking()) {
      @let accounts = store.accounts();
      <form (submit)="send($event)" aria-labelledby="refund">
        <h3 id="refund">Refund paid out</h3>
        @if (sent()) {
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
            <select name="account" (change)="write(store.account, $event)">
              <option value="" [selected]="!store.account()">Pick an account</option>
              @for (account of accounts.accounts; track account.code) {
                <option [value]="account.code" [selected]="account.code === store.account()">{{ account.label }}</option>
              }
            </select>
          </label>
          <label>
            Which day did it go back?
            <input name="date" type="date" [max]="now().today" [value]="store.date()" (input)="write(store.date, $event)" />
          </label>
          <label>
            Amount paid back
            <input name="amount" class="amount" inputmode="decimal" autocomplete="off" [value]="store.amount()" (input)="write(store.amount, $event)" />
          </label>
          <p class="muted">The invoice then owes that much less back, and the books take back the GST due on the money, dated that day.</p>
          @if (store.stopped(); as stopped) {
            <app-notice wrong>{{ stopped.said }} <app-chart-link [said]="stopped.said" /></app-notice>
          }
        }
        <div>
          @if (accounts.kind === 'open' && accounts.accounts.length) {
            <button type="submit" class="go" [disabled]="store.sending()">{{ openDay() ? 'Record it, booked on ' + openDay() : 'Record the refund' }}</button>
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
  `,
})
export class RefundComponent {
  readonly invoice = input.required<string>();
  readonly owed = input.required<string>();
  readonly decimals = input.required<number>();
  readonly sent = input.required<boolean>();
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
    const day = this.store.stopped()?.openDay;
    return day ? formatDay(day, this.now().year) : '';
  });

  protected async ask(asking: boolean): Promise<void> {
    this.asking.set(asking);
    this.store.forget();
    if (asking) {
      this.store.date.set(this.now().today);
      this.store.amount.set(formatFigure(this.owed(), this.decimals()));
      await this.store.load();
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
