import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output, signal, type WritableSignal } from '@angular/core';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { PaidOtherStore, whatItDoes } from './paid-other-state.ts';

@Component({
  selector: 'app-paid-other',
  imports: [NoticeComponent],
  template: `
    @if (asking()) {
      @let accounts = store.accounts();
      <form (submit)="send($event)" aria-labelledby="paid-other">
        <h3 id="paid-other">Paid another way</h3>
        @if (accounts.kind === 'loading') {
          <p class="muted" role="status">Loading…</p>
        } @else if (accounts.kind === 'failed') {
          <app-notice wrong>The accounts could not be loaded.</app-notice>
          <div><button type="button" (click)="store.load()">Try again</button></div>
        } @else if (!accounts.accounts.length) {
          <app-notice>There is no account to pay from yet. Add an equity or liability account for it to your chart of accounts.</app-notice>
        } @else {
          <label>
            From which account?
            <select name="account" (change)="write(store.account, $event)">
              <option value="" [selected]="!store.account()">Pick an account</option>
              @for (account of accounts.accounts; track account.code) {
                <option [value]="account.code" [selected]="account.code === store.account()">{{ account.label }}</option>
              }
            </select>
          </label>
          <label>
            Which day was it paid?
            <input name="date" type="date" [max]="now().today" [value]="store.date()" (input)="write(store.date, $event)" />
          </label>
          <label>
            Amount paid
            <input name="amount" class="amount" inputmode="decimal" autocomplete="off" [value]="store.amount()" (input)="write(store.amount, $event)" />
          </label>
          <div class="effect" aria-live="polite">
            @if (effect(); as said) {
              <p>{{ said }}</p>
              @if (accounts.registered) {
                <p class="muted">If you account for GST when you pay, its GST counts from that day.</p>
              }
            }
          </div>
          @if (store.stopped(); as stopped) {
            <app-notice wrong>{{ stopped.said }}</app-notice>
          }
        }
        <div>
          @if (accounts.kind === 'open' && accounts.accounts.length) {
            <button type="submit" class="go" [disabled]="store.sending()">{{ openDay() ? 'Record it, booked on ' + openDay() : 'Record the payment' }}</button>
          }
          <button type="button" class="quiet" data-close [disabled]="store.sending()" (click)="ask(false)">Cancel</button>
        </div>
      </form>
    } @else {
      <button type="button" class="quiet" data-ask (click)="ask(true)">Paid another way</button>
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
    .effect {
      display: grid;
      align-items: stretch;
      gap: var(--s2);
    }
    div {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s4);
      align-items: center;
    }
  `,
})
export class PaidOtherComponent {
  readonly bill = input.required<string>();
  readonly supplier = input.required<string>();
  readonly owing = input.required<string>();
  readonly decimals = input.required<number>();
  readonly done = output();

  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new PaidOtherStore(inject(API));
  protected readonly asking = signal(false);
  protected readonly now = computed(() => {
    const state = this.#session.state();
    const day = state.kind === 'signed-in' ? today(state.session.timeZone) : '';
    return { today: day, year: Number(day.slice(0, 4)) };
  });
  protected readonly effect = computed(() => {
    const accounts = this.store.accounts();
    const picked = accounts.kind === 'open' ? accounts.accounts.find(({ code }) => code === this.store.account()) : undefined;
    const day = this.store.date() ? formatDay(this.store.date(), this.now().year) : '';
    return whatItDoes(this.store.amount(), picked, this.supplier(), day, this.decimals(), this.openDay());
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
      this.store.amount.set(formatFigure(this.owing(), this.decimals()));
      await this.store.load();
    }
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(asking ? 'select, [data-close]' : '[data-ask]')?.focus(), { injector: this.#injector });
  }

  protected write(field: WritableSignal<string>, event: Event): void {
    field.set((event.target as HTMLInputElement | HTMLSelectElement).value);
    this.store.forget();
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    if ((await this.store.send(this.bill(), this.decimals(), this.now().year)) === 'done') this.done.emit();
  }
}
