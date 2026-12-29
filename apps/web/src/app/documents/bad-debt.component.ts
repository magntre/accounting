import { Component, computed, ElementRef, inject, Injector, input, linkedSignal, resource, type WritableSignal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { BookingComponent } from '../bank/booking.component.ts';
import { chart } from '../books/books-api.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { BadDebtStore, gstWords } from './bad-debt-state.ts';
import { bookingLines } from './credit-note-state.ts';
import { oneDocument } from './documents-api.ts';
import { documentsProblem, money } from './documents-view.ts';

const list = '/sales/invoices';

@Component({
  selector: 'app-bad-debt',
  imports: [FinalYearComponent, BookingComponent, NoticeComponent, PageComponent, RouterLink, ChartLinkComponent],
  template: `
    @let shown = view();
    @let store = draft();
    <app-page [heading]="shown ? shown.title : 'Write off as a bad debt'">
      <a back [routerLink]="[list, id()]" queryParamsHandling="preserve"><span aria-hidden="true">‹</span> Invoice</a>
      @if (invoice.isLoading() || accounts.isLoading()) {
        <p class="muted" role="status">Loading…</p>
      } @else if (failure(); as error) {
        <app-notice wrong>{{ problem(error) }}</app-notice>
        <button type="button" (click)="reload()">Try again</button>
      } @else if (shown && !shown.open) {
        <app-notice>This invoice cannot be written off: nothing may be owed on it, or it may not be in the books.</app-notice>
      } @else if (shown) {
        <p>Use this when the invoice was right but you will not be paid. If the price changed or goods came back, <a [routerLink]="[list, id(), 'credit-note']" queryParamsHandling="preserve">enter a credit note</a> instead.</p>
        <p class="muted">A write-off counts once the debt is bad and you have written it off in your books in that period. This page records the writing off, on the date you give. For income tax, a bad debt is deducted in the income year it is written off.</p>
        <form aria-label="Bad debt" novalidate (submit)="check($event)">
          <fieldset class="bare" [disabled]="store.step() === 'sending'">
            <div class="fields">
              <label>Day you wrote it off <input name="date" type="date" [max]="now().today" [value]="store.date()" (input)="write(store.date, $event)" (change)="look()" /></label>
              <label>Amount, with GST <input class="amount" name="amount" inputmode="decimal" autocomplete="off" [placeholder]="'All ' + shown.owing" [value]="store.amount()" (input)="write(store.amount, $event)" (change)="look()" /></label>
              <label class="wide">Expense account
                <select name="account" (change)="write(store.account, $event); look()">
                  <option value="" [selected]="!store.account()">Choose…</option>
                  @for (account of shown.accounts; track account.code) {
                    <option [value]="account.code" [selected]="store.account() === account.code">{{ account.code }} {{ account.name }}</option>
                  }
                </select>
              </label>
              <label class="wide">Why will it not be paid? <input name="reason" maxlength="500" autocomplete="off" [value]="store.reason()" (input)="write(store.reason, $event)" /></label>
            </div>
            <p class="muted">Leave the amount empty to write off all that is owed. Money that comes later cannot be recorded against this invoice yet.</p>
          </fieldset>
          <app-final-year [date]="bookedOn()" />
          <div class="preview" aria-live="polite">
            @let preview = store.preview();
            @if (preview.kind === 'asking') {
              <p class="muted" role="status">Working out what will be booked…</p>
            } @else if (preview.kind === 'ready') {
              @if (preview.plan.moved; as moved) {
                <app-notice>
                  @for (words of movedWords(moved, store.date()); track $index) {
                    <span>{{ words }}</span>
                  }
                </app-notice>
              }
              <app-booking caption="What will be booked" [entry]="entry(preview.plan)" [decimals]="shown.decimals" />
              <p>{{ gst() }}</p>
              @if (shown.foreign) {
                <p class="muted">It is booked at the exchange rate of the invoice, so the write-off itself makes no gain or loss.</p>
              }
            }
          </div>
          @if (store.stopped()) {
            <app-notice wrong>{{ store.stopped() }} <app-chart-link [said]="store.stopped()" /></app-notice>
          }
          @if (store.step() !== 'writing' && preview.kind === 'ready') {
            <div class="asking" role="group" aria-label="Write off the debt">
              <p>Write off {{ figure(preview.plan.gross.amount) }} {{ shown.currency }} of this invoice as a bad debt?</p>
              <div class="bar">
                <button type="button" class="go" [disabled]="store.step() === 'sending'" (click)="book()">{{ preview.plan.moved ? 'Write it off, booked on ' + movedDay(preview.plan.moved.bookedOn) : 'Write it off' }}</button>
                <button type="button" class="quiet" data-keep [disabled]="store.step() === 'sending'" (click)="keep()">Keep editing</button>
              </div>
            </div>
          } @else {
            <div class="bar">
              <button type="submit" class="go" data-check (mousedown)="$event.preventDefault()">Write off as a bad debt</button>
            </div>
          }
        </form>
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0;
      max-width: 44rem;
    }
    app-notice span {
      display: block;
    }
    form,
    .bare,
    .preview,
    .asking {
      display: grid;
      gap: var(--s3);
      margin: 0;
      padding: 0;
      min-width: 0;
    }
    form {
      max-width: 44rem;
    }
    .bare {
      border: 0;
    }
    .fields {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--s2) var(--s4);
    }
    label {
      display: grid;
      gap: var(--s1);
    }
    .wide {
      grid-column: 1 / -1;
    }
    @media (max-width: 700px) {
      .fields {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class BadDebtComponent {
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly list = list;
  protected readonly movedDay = movedDay;
  protected readonly movedWords = movedWords;
  protected readonly problem = documentsProblem;
  protected readonly entry = bookingLines;
  protected readonly draft = linkedSignal({ source: () => this.id(), computation: () => new BadDebtStore(this.#api) });

  protected readonly now = computed(() => {
    const state = this.#session.state();
    const signedIn = state.kind === 'signed-in' ? state.session : undefined;
    return { today: signedIn ? today(signedIn.timeZone) : '', currency: signedIn?.currency ?? '' };
  });

  protected readonly invoice = resource({
    params: () => this.id(),
    loader: async ({ params }) => {
      const invoice = await oneDocument(this.#api, 'sales', params);
      this.draft().date.set(this.now().today);
      return invoice;
    },
  });

  protected readonly accounts = resource({ loader: () => chart(this.#api) });

  protected readonly failure = computed(() => {
    const error = this.invoice.error() ?? this.accounts.error();
    return error instanceof ApiError ? error : error && badAnswer();
  });

  protected readonly bookedOn = computed(() => {
    const store = this.draft();
    const preview = store.preview();
    return (preview.kind === 'ready' ? preview.plan.moved?.bookedOn : undefined) ?? store.date();
  });

  protected readonly view = computed(() => {
    if (!this.invoice.hasValue() || !this.accounts.hasValue()) return undefined;
    const invoice = this.invoice.value();
    const { decimals } = invoice;
    return {
      title: `Write off ${['invoice', invoice.number, invoice.party].filter(Boolean).join(' ')} as a bad debt`,
      open: invoice.actions.includes('write_off_debt') && decimals !== null,
      decimals: decimals ?? 0,
      currency: invoice.currency,
      foreign: invoice.currency !== this.now().currency,
      owing: money(invoice.owing, decimals, this.now().currency),
      accounts: this.accounts.value().filter((account) => account.type === 'expense' && !account.stopped && !account.reserved),
    };
  });

  protected readonly gst = computed(() => {
    const preview = this.draft().preview();
    if (preview.kind !== 'ready') return '';
    const year = Number(this.now().today.slice(0, 4));
    return gstWords(preview.plan, (amount) => this.figure(amount), formatDay(this.draft().date(), year));
  });

  protected figure(amount: string): string {
    return formatFigure(amount, this.view()?.decimals ?? 0);
  }

  protected reload(): void {
    this.invoice.reload();
    this.accounts.reload();
  }

  protected write(field: WritableSignal<string>, event: Event): void {
    field.set((event.target as HTMLInputElement).value);
    if (field === this.draft().reason) this.draft().keep();
    else this.draft().forget();
  }

  protected look(): void {
    void this.draft().look(this.id(), this.view()?.decimals ?? 0);
  }

  protected async check(event: Event): Promise<void> {
    event.preventDefault();
    await this.draft().check(this.id(), this.view()?.decimals ?? 0);
    if (this.draft().step() === 'asking') this.#focus('[data-keep]');
  }

  protected keep(): void {
    this.draft().keep();
    this.#focus('[data-check]');
  }

  protected async book(): Promise<void> {
    if ((await this.draft().book(this.id(), this.view()?.decimals ?? 0)) === 'done') {
      await this.#router.navigate([list, this.id()], { queryParamsHandling: 'preserve' });
      return;
    }
    this.#focus('[data-check]');
  }

  #focus(selector: string): void {
    focusAfterRender(this.#host.nativeElement, selector, this.#injector);
  }
}
