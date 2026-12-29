import { Component, computed, inject, input, linkedSignal, resource } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { focusHeading } from '../../../../../libs/web/src/focus.ts';
import { ApiError } from '../api.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { recordSupplyInfo, withdrawSupplyInfo, oneDocument, type Kind } from './documents-api.ts';
import { documentView, heldBack, offersInvoice, waitingForLedger } from './document-view.ts';
import { FilePanelComponent } from './file-panel.component.ts';
import { FilesLinkComponent } from './files-link.component.ts';
import { pageFiles } from './files-parts.ts';
import { PaidOtherComponent } from './paid-other.component.ts';
import { otherWay, refundOwed } from './paid-other-state.ts';
import { RefundComponent } from './refund.component.ts';
import { TaxInvoiceComponent } from './tax-invoice.component.ts';
import { claimedWhen } from './tax-invoice-state.ts';
import { TakeBackComponent } from './take-back.component.ts';
import { AddNumberComponent } from './add-number.component.ts';
import { BookLeftOutComponent } from './book-left-out.component.ts';
import { NotHeldComponent } from './not-held.component.ts';
import { UndoCreditComponent } from './undo-credit.component.ts';
import { SetOffComponent } from './set-off.component.ts';
import { creditSide, offeredSide, setOffCredit, setOffOffered } from './set-off-state.ts';
import { decimalsFor, mayDiscard } from './draft-view.ts';
import { BookAgainComponent } from './book-again.component.ts';
import { VoidDocumentComponent } from './void.component.ts';
import { WriteOffComponent } from './write-off.component.ts';
import { documentsProblem, pageWords } from './documents-view.ts';
import { lookAgain } from '../look-again.ts';

@Component({
  selector: 'app-document',
  imports: [BookAgainComponent, FilePanelComponent, FilesLinkComponent, NotHeldComponent, NoticeComponent, PageComponent, PaidOtherComponent, RefundComponent, RouterLink, SetOffComponent, TakeBackComponent, AddNumberComponent, BookLeftOutComponent, TaxInvoiceComponent, UndoCreditComponent, VoidDocumentComponent, WriteOffComponent],
  template: `
    @let shown = view();
    <app-page [heading]="shown?.title ?? words.one">
      <a back [routerLink]="list" queryParamsHandling="preserve"><span aria-hidden="true">‹</span> {{ words.heading }}</a>
      <p say>
        @if (shown) {
          {{ shown.owed }} <span [class.wrong]="shown.late">{{ shown.due }}</span>
        }
      </p>
      @if (document.isLoading() && !(looked() > 0 && document.hasValue())) {
        <p class="muted" role="status">Loading…</p>
      } @else if (failure(); as error) {
        <app-notice wrong>
          {{ problem(error) }}
          @if (error.requestId) {
            Reference: {{ error.requestId }}
          }
        </app-notice>
        <button type="button" (click)="document.reload()">Try again</button>
      } @else if (shown) {
        @if (shown.refusal) {
          <app-notice wrong>Not in the books: {{ shown.refusal }}</app-notice>
        }
        @if (document.value()?.bookAgain; as refused) {
          <app-book-again [posting]="refused" (done)="changedNow()" />
        }
        @if (shown.notBooked) {
          <app-notice wrong>{{ shown.notBooked }}</app-notice>
        }
        @if (received()) {
          <app-notice>{{ received() }}</app-notice>
        }
        @if (invoiceOffered()) {
          <app-notice>The GST on this bill is not claimed until you have its tax invoice. <a href="#tax-invoice" (click)="toTaxInvoice($event)">Record it</a></app-notice>
        }
        @if (shown.leftOut) {
          <app-notice>{{ shown.leftOut }}</app-notice>
        }
        @if (document.value()?.raisedHere && !shown.voided) {
          <app-notice>This invoice cannot be printed here yet.</app-notice>
        }
        @if (shown.voided; as voided) {
          <app-notice>
            Why it is void: {{ voided.reason }}
            <span [class.wrong]="voided.wrong">{{ voided.state }}</span>
          </app-notice>
        }
        <div class="beside">
          <div>
          <section>
            <div class="titled">
              <h2 id="lines">Lines</h2>
              <app-files-link [files]="files" />
            </div>
            <table class="rows" aria-labelledby="lines">
              <thead>
                <tr>
                  <th scope="col">{{ shown.sold }}</th>
                  <th scope="col" class="amount wide">Net</th>
                  <th scope="col" class="amount wide">GST</th>
                  <th scope="col" class="amount">Amount</th>
                </tr>
              </thead>
              <tbody>
                @for (line of shown.lines; track $index) {
                  <tr>
                    <td class="details">
                      {{ line.what }}
                      <span class="muted">{{ line.under }}</span>
                      <span class="muted narrow-only">net {{ line.net }} + GST {{ line.tax }}</span>
                    </td>
                    <td class="amount wide">{{ line.net }}</td>
                    <td class="amount wide">{{ line.tax }}</td>
                    <td class="amount">{{ line.gross }}</td>
                  </tr>
                }
              </tbody>
            </table>
            <dl class="totals">
              <dt>Net</dt>
              <dd>{{ shown.net }}</dd>
              <dt>GST</dt>
              <dd>{{ shown.tax }}</dd>
              <dt class="strong">{{ shown.totalName }}</dt>
              <dd class="strong">{{ shown.total }}</dd>
            </dl>
          </section>
          <section>
            <h2 id="payments">Payments</h2>
            @if (shown.payments.length) {
              <table class="rows" aria-labelledby="payments">
                <tbody>
                  @for (payment of shown.payments; track $index) {
                    <tr>
                      <td class="day">{{ payment.day }}</td>
                      <td class="details">
                        @if (payment.bankLine) {
                          <a routerLink="/bank/lines" [queryParams]="{ account: payment.bankLine.account, line: payment.bankLine.id, show: 'all' }">{{ payment.bankLine.label }}</a>
                        } @else if (payment.other) {
                          {{ payment.from }} <a [routerLink]="['/purchases/bills', payment.other.bill]" queryParamsHandling="preserve">{{ payment.other.label }}</a>
                        } @else {
                          {{ payment.from }}
                        }
                        @if (payment.state) {
                          <span [class]="payment.wrong ? 'wrong' : 'muted'">{{ payment.state }}</span>
                        }
                        @if (payment.refusal) {
                          <span class="wrong">{{ payment.refusal }}</span>
                        }
                        @if (payment.takeBack && mayTakeBack()) {
                          <app-take-back [document]="id()" [kind]="kind" [payment]="payment.takeBack" [amount]="payment.back!" [on]="payment.takenOn!" [setOff]="!!payment.other" [held]="!!payment.held" (done)="changedNow()" />
                        }
                        @if (heldSaid()[$index]; as held) {
                          <span class="muted">{{ held.words }}</span>
                          @if (held.credit) {
                            <button type="button" class="quiet" (click)="showCredit(held.credit)">Show credit note {{ held.credit }}</button>
                          }
                        }
                        @for (item of payment.tax; track item.id) {
                          <app-write-off [bill]="id()" [item]="item" (done)="changedNow()" />
                        }
                      </td>
                      <td class="amount">{{ payment.amount }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="muted">No payments yet.</p>
            }
            @for (left of shown.paymentsLeftOut; track left.payment) {
              <div class="left-out">
                <p class="muted">{{ left.said }}</p>
                @if (mayBookLeftOut()) {
                  <app-book-left-out [document]="id()" [payment]="left.payment" [amount]="left.amount" (done)="changedNow()" />
                }
              </div>
            }
            @if (shown.left; as left) {
              <dl class="totals">
                <dt class="strong">{{ left.label }}</dt>
                <dd class="strong">{{ left.amount }}</dd>
              </dl>
            }
            @if (otherWay(); as other) {
              @if (other.kind === 'foreign') {
                <p class="muted other">A bill in {{ other.currency }} is paid from a bank line.</p>
              } @else {
                <app-paid-other class="other" [bill]="id()" [owing]="other.owing" [decimals]="other.decimals" (done)="changedNow()" />
              }
            }
            @if (setOff(); as side) {
              <app-set-off class="other" [side]="side" (done)="changedNow()" />
            }
            @if (refundable(); as owed) {
              <app-refund class="other" [invoice]="id()" [owed]="owed.amount" [decimals]="owed.decimals" [sent]="owed.sent" [currency]="owed.currency" (done)="changedNow()" />
            }
          </section>
          @if (shown.credits.length || mayCredit() || mayWriteOffDebt()) {
            <section>
              <h2 id="credits">{{ writtenOff(shown.credits) ? 'Credit notes and write-offs' : 'Credit notes' }}</h2>
              @if (shown.credits.length) {
                <table class="rows" aria-labelledby="credits">
                  <tbody>
                    @for (credit of shown.credits; track $index) {
                      <tr [id]="'credit-' + credit.number">
                        <td class="day">{{ credit.day }}</td>
                        <td class="details">
                          {{ credit.title }}
                          <span class="muted">{{ credit.reason }}</span>
                          @if (credit.closing) {
                            <span class="muted">{{ credit.closing }}</span>
                          }
                          @if (credit.state) {
                            <span [class]="credit.wrong ? 'wrong' : 'muted'">{{ credit.state }}</span>
                          }
                          @if (credit.undo && mayUndoCredit()) {
                            <app-undo-credit [document]="id()" [kind]="kind" [credit]="credit.undo" [number]="credit.number" [amount]="credit.amount" [on]="credit.undoOn" [credits]="shown.credits" [debt]="credit.kind === 'bad_debt'" (done)="changedNow()" />
                          }
                          @for (item of credit.tax; track item.id) {
                            <app-write-off [bill]="id()" [item]="item" (done)="changedNow()" />
                          }
                        </td>
                        <td class="amount">{{ credit.amount }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              }
              @if (mayCredit()) {
                <p class="credit"><a routerLink="credit-note" queryParamsHandling="preserve">Enter a credit note</a></p>
              }
              @if (mayWriteOffDebt()) {
                <p class="credit"><a routerLink="bad-debt" queryParamsHandling="preserve">Write off as a bad debt</a></p>
              }
            </section>
          }
          <section>
            <h2>About this {{ words.one.toLowerCase() }}</h2>
            <dl class="about">
              @for (fact of shown.about; track fact.label) {
                <dt class="muted">{{ fact.label }}</dt>
                <dd>
                  {{ fact.value }}
                  @if (shown.removal && fact.label === 'Came from') {
                    <a routerLink="/settings/unpaid">Unpaid invoices and bills</a>.
                  }
                </dd>
              }
              @if (shown.taxInvoice; as held) {
                <dt class="muted">Tax invoice</dt>
                <dd id="tax-invoice">
                  {{ held }}
                  @if (invoiceOffered()) {
                    <app-tax-invoice what="bill" [save]="holdTaxInvoice" (done)="recorded($event)" />
                  }
                  @if (mayWithdraw()) {
                    <app-not-held what="bill" [save]="withdrawTaxInvoice" (done)="withdrawn()" />
                  }
                </dd>
              }
            </dl>
            @if (document.value(); as loaded) {
              @if (loaded.actions.includes('add_number')) {
                <app-add-number class="repeat" [id]="loaded.id" (done)="changedNow()" />
              }
            }
            @if (repeatable()) {
              <p class="repeat"><a routerLink="/purchases/bills/repeats/new" [queryParams]="{ from: id() }">Make this repeat</a></p>
            }
          </section>
          @if (shown.history.length) {
            <section>
              <h2 id="history">History</h2>
              <ol class="history" aria-labelledby="history">
                @for (event of shown.history; track $index) {
                  <li>
                    <time class="muted" [attr.datetime]="event.at">{{ event.when }}</time>
                    <span>{{ event.what }} <span class="muted">{{ event.by }}</span></span>
                  </li>
                }
              </ol>
            </section>
          }
          @if (document.value(); as loaded) {
            @if (loaded.actions.includes('void')) {
              <app-void-document [kind]="kind" [id]="loaded.id" [total]="shown.namedTotal" [day]="shown.day" [bookedOn]="shown.bookedOn" [voidOn]="loaded.voidOn ?? ''" [kept]="shown.voided?.reason ?? ''" [unbooked]="loaded.booking.state === 'refused'" (done)="changedNow()" />
            }
          }
          </div>
          <app-file-panel [files]="files" />
        </div>
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0;
    }
    h2 {
      margin: 0 0 var(--s2);
    }
    .left-out {
      margin-top: var(--s2);
      padding-inline: var(--s3);
    }
    @media (max-width: 700px) {
      .left-out {
        padding-inline: var(--s1);
      }
    }
    .credit,
    .repeat {
      margin-top: var(--s3);
    }
    app-notice span {
      display: block;
    }
    #tax-invoice {
      display: grid;
      justify-items: start;
      gap: var(--s2);
    }
    .other {
      display: block;
      margin-top: var(--s3);
    }
    app-void-document,
    section + section {
      margin-top: var(--s4);
    }
    .wrong {
      color: var(--late);
    }
    .details > span {
      display: block;
      font-weight: 400;
    }
    .history {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .history li {
      display: grid;
      grid-template-columns: 9rem minmax(0, 1fr);
      gap: var(--s3);
      padding-block: var(--s1);
      overflow-wrap: anywhere;
    }
    .totals dd {
      margin: 0;
    }
    .totals {
      display: grid;
      gap: var(--s1) var(--s6);
      margin: var(--s2) 0 0;
      grid-template-columns: auto auto;
      justify-content: end;
      padding-inline: var(--s3);
      text-align: right;
    }
    .strong {
      font-weight: var(--strong);
    }
    .details > span.narrow-only {
      display: none;
    }
    @media (max-width: 700px) {
      .wide {
        display: none;
      }
      .details > span.narrow-only {
        display: block;
      }
      .totals {
        padding-inline: var(--s1);
      }
    }
  `,
})
export class DocumentComponent {
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #kind = inject(ActivatedRoute).snapshot.data['kind'] as Kind;
  protected readonly kind = this.#kind;
  protected readonly files = pageFiles(this.#kind, () => this.id());
  protected readonly words = pageWords[this.#kind];
  protected readonly list = this.#kind === 'sales' ? '/sales/invoices' : '/purchases/bills';
  protected readonly problem = documentsProblem;

  protected readonly document = resource({
    params: () => this.id(),
    loader: ({ params }) => oneDocument(this.#api, this.#kind, params),
  });

  protected readonly failure = computed(() => {
    const error = this.document.error();
    return error instanceof ApiError ? error : error && new ApiError(502, 'bad_answer', '');
  });

  protected readonly repeatable = computed(() => {
    const now = this.#session.state();
    if (this.#kind !== 'purchases' || !this.document.hasValue() || now.kind !== 'signed-in') return false;
    const { permissions } = now.session;
    const bill = this.document.value();
    return !bill.voided && mayDiscard(permissions) && decimalsFor(bill.currency, now.session) !== null;
  });

  protected readonly mayBookLeftOut = computed(() => this.document.hasValue() && this.document.value().actions.includes('book_left_out'));
  protected readonly mayTakeBack = computed(() => this.document.hasValue() && this.document.value().actions.includes('undo_payment'));

  protected readonly mayUndoCredit = computed(() => this.document.hasValue() && this.document.value().actions.includes('undo_credit'));

  protected readonly received = linkedSignal({ source: () => this.id(), computation: () => '' });

  protected readonly invoiceOffered = computed(() => {
    const shown = this.view();
    if (!shown || !this.document.hasValue()) return false;
    return offersInvoice(this.document.value().actions, [...shown.payments, ...shown.credits].flatMap(({ tax }) => tax));
  });

  protected readonly mayCredit = computed(() => this.document.hasValue() && this.document.value().actions.includes('credit'));
  protected readonly mayWriteOffDebt = computed(() => this.document.hasValue() && this.document.value().actions.includes('write_off_debt'));

  protected readonly otherWay = computed(() => {
    const now = this.#session.state();
    if (this.#kind !== 'purchases' || !this.document.hasValue() || now.kind !== 'signed-in') return undefined;
    return otherWay(this.document.value(), now.session);
  });

  protected readonly setOff = computed(() => {
    const now = this.#session.state();
    if (this.#kind !== 'purchases' || !this.document.hasValue() || now.kind !== 'signed-in') return undefined;
    const credit = setOffCredit(this.document.value(), now.session);
    if (credit) return creditSide(credit);
    const offered = setOffOffered(this.document.value(), now.session);
    return offered && offeredSide(offered);
  });

  protected readonly refundable = computed(() => {
    const now = this.#session.state();
    if (this.#kind !== 'sales' || !this.document.hasValue() || now.kind !== 'signed-in') return undefined;
    return refundOwed(this.document.value(), now.session);
  });

  protected readonly looked = linkedSignal({ source: () => this.id(), computation: () => 0 });

  protected readonly heldSaid = computed(() => {
    const now = this.#session.state();
    if (!this.document.hasValue() || now.kind !== 'signed-in') return [];
    const mayUndo = now.session.permissions?.includes('bank.coding.undo') ?? false;
    const document = this.document.value();
    return document.payments.map((payment) => heldBack(document, payment, mayUndo));
  });

  protected writtenOff(credits: readonly { kind?: string }[]): boolean {
    return credits.some(({ kind }) => kind !== undefined);
  }

  protected showCredit(number: string): void {
    document.getElementById(`credit-${number}`)?.scrollIntoView({ block: 'center' });
  }

  constructor() {
    lookAgain(
      () => (this.document.isLoading() || !this.document.hasValue() ? undefined : waitingForLedger(this.document.value())),
      () => this.document.reload(),
      this.looked,
    );
  }

  protected changedNow(): void {
    this.looked.set(0);
    this.document.reload();
    focusHeading();
  }

  protected readonly holdTaxInvoice = (heldOn: string) => recordSupplyInfo(this.#api, this.id(), heldOn);

  protected readonly mayWithdraw = computed(() => this.document.hasValue() && this.document.value().actions.includes('withdraw_supply_information'));

  protected toTaxInvoice(event: Event): void {
    event.preventDefault();
    document.querySelector<HTMLElement>('#tax-invoice button')?.focus();
  }

  protected readonly withdrawTaxInvoice = () => withdrawSupplyInfo(this.#api, this.id());

  protected withdrawn(): void {
    this.received.set('');
    this.changedNow();
  }

  protected recorded(heldOn: string): void {
    const now = this.#session.state();
    if (now.kind === 'signed-in') this.received.set(claimedWhen(heldOn, Number(today(now.session.timeZone).slice(0, 4))));
    this.changedNow();
  }

  protected readonly view = computed(() => {
    const now = this.#session.state();
    if (!this.document.hasValue() || now.kind !== 'signed-in') return undefined;
    const { currency, timeZone } = now.session;
    return documentView(this.document.value(), this.#kind, { currency, timeZone, today: today(timeZone) });
  });
}
