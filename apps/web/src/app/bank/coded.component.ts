import { afterNextRender, Component, ElementRef, inject, Injector, input, output, runInInjectionContext, signal, type OnInit, type Signal } from '@angular/core';
import { formatAmount, formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { claimedWhen } from '../documents/tax-invoice-state.ts';
import { TaxInvoiceComponent } from '../documents/tax-invoice.component.ts';
import { NotHeldComponent } from '../documents/not-held.component.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { BookingComponent } from './booking.component.ts';
import { answered, CodedStore, stillBooking } from './coded-state.ts';
import { claimedQuestion, notTakenBack } from './coding-texts.ts';
import { convertedText } from './conversion-texts.ts';
import type { Line } from './entry-state.ts';
import { lookAgain } from '../look-again.ts';
import { ANNOUNCER } from '../../../../../libs/web/src/announcer.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-coded',
  imports: [FinalYearComponent, BookingComponent, NoticeComponent, NotHeldComponent, TaxInvoiceComponent, ChartLinkComponent, SayDirective],
  template: `
    @let now = store.state();
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading the coding…</p>
      }
      @case ('failed') {
        <app-notice wrong>The coding could not be loaded.</app-notice>
        <p class="actions">
          <button type="button" (click)="load()">Try again</button>
          <button type="button" class="quiet" (click)="closed.emit()">Close</button>
        </p>
      }
      @case ('coded') {
        @let coding = now.coding;
        <app-booking [caption]="coding.state === 'booked' ? 'What was booked' : 'What was to be booked'" [entry]="coding.entry" [decimals]="line().decimals" />
        @if (coding.converted; as other) {
          <p class="muted">{{ convertedWords(other) }}</p>
        }
        @if (coding.contact) {
          <p class="muted">{{ payeeLabel() }} {{ coding.contact.name }}.</p>
        }
        @if (coding.note) {
          <p class="muted">Note: {{ coding.note }}</p>
        }
        @if (coding.undo?.state !== 'pending') {
          @if (coding.was; as was) {
            <p class="refused">{{ changedSince(was) }}</p>
          }
          @if (coding.gone) {
            <p class="refused">The bank no longer lists this line. If the money did not move, take the coding back.</p>
          }
        }
        <div>
          @if (coding.state === 'pending') {
            <p class="muted" appSay>On its way to the ledger. It can be taken back once it is booked.</p>
          } @else if (coding.state === 'conflicted') {
            <app-notice wrong>Not booked: the ledger already holds a different booking. Tell the person who runs the server.</app-notice>
          } @else if (!coding.undo) {
            <p class="muted">Taking it back books the opposite entry. Nothing is removed{{ coding.gone ? '.' : ', and the line can then be coded again.' }}</p>
          } @else if (coding.undo.state === 'pending') {
            <p class="muted" appSay>Being taken back. The line can be coded again once the ledger has the opposite entry.</p>
          } @else if (coding.undo.state === 'refused') {
            <app-notice wrong>{{ notTakenBack(coding.undo.refusal) }}</app-notice>
          } @else {
            <app-notice wrong>Not taken back: the ledger already holds a different booking. Tell the person who runs the server.</app-notice>
          }
        </div>
        @if (recorded()) {
          <p appSay>{{ recorded() }}</p>
        }
        @if (coding.supplyWanted && coding.state === 'booked' && (!coding.undo || coding.undo.state === 'refused')) {
          <p class="muted">{{ coding.refund ? claimedQuestion + ' No, I never had its tax invoice' : 'Tax invoice: not held' }}</p>
          <app-tax-invoice [what]="coding.refund ? 'refund' : 'line'" [save]="store.holdTaxInvoice" (done)="held($event)" />
        }
        @if (coding.supplyWithdrawable) {
          <p class="muted">{{ coding.refund ? claimedQuestion + ' Yes' : 'Tax invoice: held' }}</p>
          <app-not-held [what]="coding.refund ? 'refund' : 'line'" [save]="store.withdrawTaxInvoice" (done)="withdrawn()" />
        }
        @if (now.moved; as moved) {
          <app-notice>
            @for (words of movedWords(moved); track $index) {
              <span>{{ words }}</span>
            }
          </app-notice>
        }
        @if (now.problems.length) {
          <app-notice wrong>{{ now.problems.join(' ') }} <app-chart-link [said]="now.problems" /></app-notice>
        }
        @let open = coding.state === 'booked' && (!coding.undo || coding.undo.state === 'refused');
        @if (open) {
          <app-final-year [date]="now.moved?.bookedOn ?? line().date" />
        }
        <div class="actions">
          @if (open) {
            <button type="button" [disabled]="now.busy" (click)="takeBack()">{{ now.moved ? 'Take back, booked on ' + movedDay(now.moved.bookedOn) : 'Take back' }}</button>
          }
          @if (coding.state === 'pending' || coding.undo?.state === 'pending') {
            <button type="button" class="again" [disabled]="now.busy" (click)="load()">Check again</button>
          }
          <button type="button" class="quiet close" (click)="closed.emit()">Close</button>
        </div>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      padding-block: var(--s3);
      font-weight: 400;
    }
    p {
      margin: 0;
    }
    .refused {
      color: var(--late);
    }
    app-notice span {
      display: block;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
      margin: 0;
    }
  `,
})
export class CodedComponent implements OnInit {
  readonly line = input.required<Line>();
  protected readonly claimedQuestion = claimedQuestion;
  protected readonly notTakenBack = notTakenBack;
  readonly reopened = input.required<(id: string, inHand: boolean) => void>();
  readonly closed = output<void>();
  protected store!: CodedStore;
  protected readonly recorded = signal('');
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  readonly #announcer = inject(ANNOUNCER);
  #gaveUp?: Signal<boolean>;

  ngOnInit(): void {
    this.store = new CodedStore(this.#api, this.line().id);
    this.#gaveUp = runInInjectionContext(this.#injector, () => lookAgain(() => this.#waiting(), () => void this.#askAgain()));
    this.load();
  }

  protected readonly movedWords = movedWords;
  protected readonly movedDay = movedDay;

  protected convertedWords(other: Parameters<typeof convertedText>[0]): string {
    return convertedText(other, new Date().getFullYear());
  }

  protected changedSince({ date, amount }: { date: string; amount: { amount: string } }): string {
    const coded = `${formatAmount(amount.amount, this.line().decimals)} on ${formatDay(date, new Date().getFullYear())}`;
    return `The bank changed this line after it was coded. It was ${coded}. Take the coding back and code it again if the books should follow.`;
  }

  protected payeeLabel(): string {
    return this.line().amount < 0n ? 'Paid to' : 'Received from';
  }

  protected load(): void {
    this.#then(this.store.load());
  }

  protected held(heldOn: string): void {
    const now = this.#session.state();
    this.recorded.set(claimedWhen(heldOn, Number(now.kind === 'signed-in' ? today(now.session.timeZone).slice(0, 4) : 0)));
    this.load();
  }

  protected withdrawn(): void {
    this.recorded.set('');
    this.load();
  }

  protected takeBack(): void {
    this.#then(this.store.takeBack());
  }

  #waiting(): boolean | undefined {
    const now = this.store.state();
    if (now.kind === 'open') return false;
    return now.kind !== 'coded' || now.busy ? undefined : stillBooking(now.coding);
  }

  async #askAgain(): Promise<void> {
    const before = this.store.state();
    if (before.kind !== 'coded') return;
    const read = await this.store.askAgain();
    const inHand = this.#inHand();
    if (read) {
      this.#announcer.say(answered(before.coding, this.store.state()));
      if (this.store.state().kind === 'open') return this.reopened()(this.line().id, inHand);
    }
    if (inHand && this.#gaveUp?.()) this.#focus('button.again');
  }

  #then(done: Promise<void>): void {
    const before = this.store.state();
    const reopened = this.reopened();
    const { id } = this.line();
    void done.then(() => {
      const now = this.store.state();
      if (before.kind === 'coded') this.#announcer.say(answered(before.coding, now));
      if (now.kind === 'open') return reopened(id, this.#inHand());
      this.#focus(this.#gaveUp?.() ? 'button.again' : 'button.close');
    });
  }

  #inHand(): boolean {
    const active = document.activeElement;
    return !active || active === document.body || this.#host.nativeElement.contains(active);
  }

  #focus(selector: string): void {
    const host = this.#host.nativeElement;
    afterNextRender(() => (host.querySelector<HTMLElement>(selector) ?? host.querySelector<HTMLElement>('button.close') ?? host.querySelector('button'))?.focus(), { injector: this.#injector });
  }
}
