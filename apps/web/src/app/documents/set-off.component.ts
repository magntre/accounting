import { Component, computed, ElementRef, inject, Injector, input, output, signal, type WritableSignal } from '@angular/core';
import type { BillPaymentPlan } from '../../../../../libs/api/src/routes.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { BookingComponent } from '../bank/booking.component.ts';
import { movedWords } from '../moved-words.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import { taxed } from './approve-texts.ts';
import { SetOffStore, type Side } from './set-off-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-set-off',
  imports: [FinalYearComponent, BookingComponent, NoticeComponent, ChartLinkComponent],
  template: `
    @if (asking()) {
      @let bills = store.accounts();
      <form (submit)="send($event)" aria-labelledby="set-off">
        <h3 id="set-off">{{ side().heading }}</h3>
        @if (bills.kind === 'loading') {
          <p class="muted" role="status">Loading…</p>
        } @else if (bills.kind === 'failed') {
          <app-notice wrong>The bills could not be loaded.</app-notice>
          <div><button type="button" (click)="store.load()">Try again</button></div>
        } @else if (!bills.accounts.length) {
          <app-notice>{{ side().none }}</app-notice>
        } @else {
          <p>{{ side().intro }}</p>
          <label>
            {{ side().which }}
            <select name="bill" (change)="pick($event)">
              <option value="" [selected]="!store.account()">{{ side().pick }}</option>
              @for (bill of bills.accounts; track bill.code) {
                <option [value]="bill.code" [selected]="bill.code === store.account()">{{ bill.label }}</option>
              }
            </select>
          </label>
          <label>
            Day of the set-off
            <input name="date" type="date" [max]="now().today" [value]="store.date()" (input)="write(store.date, $event)" (change)="look()" />
          </label>
          <app-final-year [date]="movedTo() ?? store.date()" />
          <label>
            Amount to use{{ side().currency === side().home ? '' : ', ' + side().currency }}
            <input name="amount" class="amount" inputmode="decimal" autocomplete="off" [value]="store.amount()" (input)="write(store.amount, $event)" (change)="look()" />
          </label>
          <div class="preview" aria-live="polite">
            @let preview = store.preview();
            @if (preview.kind === 'asking') {
              <p class="muted" role="status">Working out what will be booked…</p>
            } @else if (preview.kind === 'recorded') {
              <app-notice>This set-off is already recorded. Press Cancel and load the page again.</app-notice>
            } @else if (preview.kind === 'ready') {
              @let plan = preview.plan;
              <p>{{ store.sentence(plan) }}</p>
              <app-booking caption="What will be booked" [entry]="plan.entry" [decimals]="side().decimals" />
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
            }
          </div>
          @if (store.stopped(); as stopped) {
            <app-notice wrong>{{ stopped.said }} <app-chart-link [said]="stopped.said" /></app-notice>
          }
        }
        @if (store.more) {
          <p class="muted">Not every bill found by this name is listed.</p>
        }
        <div>
          @if (bills.kind === 'open' && bills.accounts.length) {
            <button type="submit" class="go" (mousedown)="$event.preventDefault()" [disabled]="store.sending()" [attr.aria-disabled]="store.preview().kind === 'asking' || null">{{ openDay() ? 'Record it, booked on ' + openDay() : 'Record the set-off' }}</button>
          }
          <button type="button" class="quiet" data-close [disabled]="store.sending()" (click)="ask(false)">Cancel</button>
        </div>
      </form>
    } @else {
      @if (side().offer) {
        <p>{{ side().offer }}</p>
      }
      <button type="button" class="quiet" data-ask (click)="ask(true)">{{ side().ask }}</button>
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
    :host > p {
      margin-bottom: var(--s2);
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
    div {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s4);
      align-items: center;
    }
  `,
})
export class SetOffComponent {
  readonly side = input.required<Side>();
  readonly done = output();

  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new SetOffStore(inject(API), () => this.side());
  protected readonly asking = signal(false);
  protected readonly now = computed(() => {
    const state = this.#session.state();
    const day = state.kind === 'signed-in' ? today(state.session.timeZone) : '';
    return { today: day, year: Number(day.slice(0, 4)) };
  });
  protected readonly movedTo = computed(() => {
    const preview = this.store.preview();
    return this.store.stopped()?.openDay ?? (preview.kind === 'ready' ? preview.plan.moved?.bookedOn : undefined);
  });
  protected readonly openDay = computed(() => {
    const day = this.movedTo();
    return day ? formatDay(day, this.now().year) : '';
  });
  protected readonly movedWords = movedWords;

  protected booked({ date }: BillPaymentPlan): string {
    return `Booked on ${formatDay(date, this.now().year)}.`;
  }

  protected gst(row: BillPaymentPlan['tax'][number], dueDay: string | undefined): string {
    const { home, decimals } = this.side();
    const counted = dueDay ? `, counted on ${formatDay(dueDay, this.now().year)}` : '';
    return `${codeLabels[row.code] ?? row.code}: ${taxed(row, home, decimals)}${counted}`;
  }

  protected look(): void {
    void this.store.look(this.side().shown, this.side().decimals, this.now().year);
  }

  protected pick(event: Event): void {
    this.store.pick((event.target as HTMLSelectElement).value);
    this.look();
  }

  protected async ask(asking: boolean): Promise<void> {
    this.asking.set(asking);
    this.store.forget();
    if (asking) {
      this.store.account.set('');
      this.store.amount.set('');
      this.store.date.set(this.now().today);
      await this.store.load();
      this.look();
    }
    focusAfterRender(this.#host.nativeElement, asking ? 'select, [data-close]' : '[data-ask]', this.#injector);
  }

  protected write(field: WritableSignal<string>, event: Event): void {
    field.set((event.target as HTMLInputElement).value);
    this.store.forget();
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    const before = this.openDay();
    if ((await this.store.send(this.side().shown, this.side().decimals, this.now().year)) === 'done') return this.done.emit();
    if (this.openDay() && this.openDay() !== before) focusAfterRender(this.#host.nativeElement, '[data-close]', this.#injector);
  }
}
