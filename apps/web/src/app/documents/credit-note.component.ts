import { Component, computed, ElementRef, inject, Injector, input, linkedSignal, resource, type WritableSignal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import type { CreditPlan } from '../../../../../libs/api/src/routes.ts';
import { BookingComponent } from '../bank/booking.component.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { bookingLines, closingWords, creditWarnings, CreditNoteStore, writtenOffSteps } from './credit-note-state.ts';
import { oneDocument, type Kind } from './documents-api.ts';
import { documentsProblem, money } from './documents-view.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';

const wordsOf = {
  sales: { list: '/sales/invoices', one: 'Invoice', noun: 'invoice', number: 'Credit note number', sold: 'Invoiced', owed: '' },
  purchases: {
    list: '/purchases/bills',
    one: 'Bill',
    noun: 'bill',
    number: 'Supplier’s credit note number',
    sold: 'Billed',
    owed: 'The supplier will then owe you',
  },
} satisfies Record<Kind, Record<string, string>>;

@Component({
  selector: 'app-credit-note',
  imports: [FinalYearComponent, BookingComponent, NoticeComponent, PageComponent, RouterLink, ChartLinkComponent],
  template: `
    @let shown = view();
    @let store = draft();
    <app-page [heading]="shown ? shown.title : 'Credit note'">
      <a back [routerLink]="[words.list, id()]" queryParamsHandling="preserve"><span aria-hidden="true">‹</span> {{ words.one }}</a>
      @if (invoice.isLoading()) {
        <p class="muted" role="status">Loading…</p>
      } @else if (failure(); as error) {
        <app-notice wrong>{{ problem(error) }}</app-notice>
        <button type="button" (click)="invoice.reload()">Try again</button>
      } @else if (shown && !shown.open) {
        <app-notice>No credit note can be entered on this {{ words.noun }}: it may be credited in full or voided, or not be in the books.</app-notice>
      } @else if (shown) {
        <form aria-label="Credit note" novalidate (submit)="check($event)">
          <fieldset class="bare" [disabled]="store.step() === 'sending'">
            <div class="fields">
              <label>{{ words.number }} <input name="number" maxlength="50" autocomplete="off" [value]="store.number()" (input)="write(store.number, $event)" /></label>
              <label>Date <input name="date" type="date" [max]="now().today" [value]="store.date()" (input)="write(store.date, $event)" (change)="look()" /></label>
              @if (kind === 'purchases') {
                <label>Day you received it, if later <input name="received" type="date" [min]="store.date()" [max]="now().today" [value]="store.received()" (input)="write(store.received, $event)" (change)="look()" /></label>
              }
              <label class="wide">Why is the credit given? <input name="reason" maxlength="500" autocomplete="off" [value]="store.reason()" (input)="write(store.reason, $event)" /></label>
            </div>
            <app-final-year [date]="bookedOn()" />
            <table class="rows" aria-label="Lines to credit">
              <thead>
                <tr>
                  <th scope="col">Line</th>
                  <th scope="col" class="amount">{{ words.sold }}</th>
                  <th scope="col" class="amount">Credit, with GST</th>
                </tr>
              </thead>
              <tbody>
                @for (line of shown.lines; track $index) {
                  <tr>
                    <td>{{ $index + 1 }}. {{ line.what }}</td>
                    <td class="amount">{{ line.gross }}</td>
                    <td class="amount">
                      <input class="amount" inputmode="decimal" autocomplete="off" [name]="'line' + ($index + 1)" [attr.aria-label]="'Credit on line ' + ($index + 1)" [value]="store.typed()[$index] ?? ''" (input)="type($index, $event)" (change)="look()" />
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </fieldset>
          <div class="preview" aria-live="polite">
            @let preview = store.preview();
            @if (preview.kind === 'asking') {
              <p class="muted" role="status">Working out what will be booked…</p>
            } @else if (preview.kind === 'ready') {
              @if (preview.plan.moved; as moved) {
                <app-notice>
                  @for (words of movedWords(moved, store.received() || store.date()); track $index) {
                    <span>{{ words }}</span>
                  }
                </app-notice>
              }
              @for (warning of warnings(kind, preview.plan); track $index) {
                <app-notice>{{ warning }}</app-notice>
              }
              <app-booking caption="What will be booked" [entry]="entry(preview.plan)" [decimals]="shown.decimals" />
              <p class="muted">A credit of {{ figure(preview.plan.gross.amount) }}{{ shown.foreign ? ' ' + shown.currency : '' }}, of which GST is {{ figure(preview.plan.tax.amount) }}{{ shown.foreign ? ' ' + shown.currency : '' }}.</p>
              @if (closing(preview.plan, shown.decimals); as words) {
                <p>{{ words }}</p>
              }
              @if (shown.foreign) {
                <p class="muted">It is booked at the exchange rate of the {{ words.noun }}, so the credit itself makes no gain or loss.</p>
              }
              @if (preview.owed) {
                <p>{{ words.owed }} {{ figure(preview.owed) }} {{ shown.currency }}. Code their refund from the bank line when it arrives.</p>
              }
            }
          </div>
          @if (store.stopped()) {
            <app-notice wrong>{{ store.stopped() }} <app-chart-link [said]="store.stopped()" /></app-notice>
            @if (store.stopped().endsWith(steps)) {
              <a [routerLink]="[words.list, id()]" queryParamsHandling="preserve">Go to the bill</a>
            }
          }
          @if (store.step() !== 'writing' && preview.kind === 'ready') {
            <div class="asking" role="group" aria-label="Book the credit note">
              <p>Book {{ figure(preview.plan.gross.amount) }} {{ shown.currency }} off this {{ words.noun }}?</p>
              <div class="bar">
                <button type="button" class="go" [disabled]="store.step() === 'sending'" (click)="book()">{{ preview.plan.moved ? 'Book it on ' + movedDay(preview.plan.moved.bookedOn) : 'Book it' }}</button>
                <button type="button" class="quiet" data-keep [disabled]="store.step() === 'sending'" (click)="keep()">Keep editing</button>
              </div>
            </div>
          } @else {
            <div class="bar">
              <button type="submit" class="go" data-check (mousedown)="$event.preventDefault()">Book the credit note</button>
            </div>
          }
        </form>
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0;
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
    td input {
      width: 8rem;
      max-width: 100%;
    }
    @media (max-width: 700px) {
      .fields {
        grid-template-columns: minmax(0, 1fr);
      }
      td input {
        width: 6rem;
      }
    }
  `,
})
export class CreditNoteComponent {
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  protected readonly kind = inject(ActivatedRoute).snapshot.data['kind'] as Kind;
  protected readonly words = wordsOf[this.kind];
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly steps = writtenOffSteps;
  protected readonly movedDay = movedDay;
  protected readonly movedWords = movedWords;
  protected readonly problem = documentsProblem;
  protected readonly entry = bookingLines;
  protected readonly warnings = creditWarnings;
  protected readonly draft = linkedSignal({ source: () => this.id(), computation: () => new CreditNoteStore(this.#api, this.kind) });

  protected readonly now = computed(() => {
    const state = this.#session.state();
    const signedIn = state.kind === 'signed-in' ? state.session : undefined;
    return { today: signedIn ? today(signedIn.timeZone) : '', currency: signedIn?.currency ?? '' };
  });

  protected readonly invoice = resource({
    params: () => this.id(),
    loader: async ({ params }) => {
      const invoice = await oneDocument(this.#api, this.kind, params);
      this.draft().date.set(this.now().today);
      return invoice;
    },
  });

  protected readonly failure = computed(() => {
    const error = this.invoice.error();
    return error instanceof ApiError ? error : error && badAnswer();
  });

  protected readonly bookedOn = computed(() => {
    const store = this.draft();
    const preview = store.preview();
    return (preview.kind === 'ready' ? preview.plan.moved?.bookedOn : undefined) ?? (store.received() || store.date());
  });

  protected readonly view = computed(() => {
    if (!this.invoice.hasValue()) return undefined;
    const invoice = this.invoice.value();
    const { decimals } = invoice;
    return {
      title: [`Credit note for ${this.words.noun}`, invoice.number, invoice.party].filter(Boolean).join(' '),
      open: invoice.actions.includes('credit') && decimals !== null,
      decimals: decimals ?? 0,
      currency: invoice.currency,
      foreign: invoice.currency !== this.now().currency,
      lines: invoice.lines.map((line) => ({ what: line.description || line.account.name, gross: money(line.gross, decimals, this.now().currency) })),
    };
  });

  protected closing(plan: CreditPlan, decimals: number): string {
    return closingWords(plan, this.kind, this.now().currency, decimals, movedDay);
  }

  protected figure(amount: string): string {
    return formatFigure(amount, this.view()?.decimals ?? 0);
  }

  protected write(field: WritableSignal<string>, event: Event): void {
    field.set((event.target as HTMLInputElement).value);
    if (field === this.draft().date || field === this.draft().received) this.draft().forget();
    else this.draft().keep();
  }

  protected type(line: number, event: Event): void {
    this.draft().change(line, (event.target as HTMLInputElement).value);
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
      await this.#router.navigate([this.words.list, this.id()], { queryParamsHandling: 'preserve' });
      return;
    }
    this.#focus('[data-check]');
  }

  #focus(selector: string): void {
    focusAfterRender(this.#host.nativeElement, selector, this.#injector);
  }
}
