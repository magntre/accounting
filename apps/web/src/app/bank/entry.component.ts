import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output, runInInjectionContext, type OnInit, type Signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { lookAgain } from '../look-again.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { API, SESSION } from '../services.ts';
import { BookingComponent } from './booking.component.ts';
import { ConversionComponent } from './conversion.component.ts';
import type { AppliedRate } from '../../../../../libs/api/src/routes.ts';
import type { CodingChoices, CodingPlan } from './coding-api.ts';
import { changedText, claimedQuestion, currencyName, differenceText, exchangeText, againText, codedSideText, earlierText, filledText, offerText, paidAbroadText, settledText, taxedText, stillWaiting, transferPlanText, waitingSideText } from './coding-texts.ts';
import { earlierFocus, EntryStore, firstAsked, fromEarlier, leftByChange, offered, payeeName, soleOffer, stillAsked, transferHints, type Line, type Made, type Typed, takesShare, type EarlierField } from './entry-state.ts';
import { billedNote, documentsOf, fitting, found, namesOf, options, matching, matchWords, payWords, transferOptions, type Option } from './find.ts';
import { comesBack, foreignDecimals, homePayout, paidOutChange, typedAmount, type Entered, type FilledFrom } from './parts-draft.ts';
import { RateLinkComponent } from '../rates/rate-link.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { AddTransfersComponent } from '../books/add-transfers.component.ts';
import { pointsToExchange, pointsToTransfers } from '../missing-role-texts.ts';
import { AddExchangeComponent } from '../books/add-exchange.component.ts';
import { FinalYearComponent } from '../final-year.ts';

type Transfers = NonNullable<CodingChoices['transfers']>;

let entries = 0;

const firstFields = { pays: '.pays input', tax: '.tax', match: '.match', earlier: '.earlier', move: '.use-transfer', go: 'button[type="submit"]' } as const;

@Component({
  selector: 'app-entry',
  imports: [FinalYearComponent, RouterLink, BookingComponent, NoticeComponent, RateLinkComponent, ChartLinkComponent, AddExchangeComponent, AddTransfersComponent, ConversionComponent],
  template: `
    @let now = store.state();
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading accounts…</p>
      }
      @case ('failed') {
        <app-notice wrong>{{ now.problems.join(' ') }}</app-notice>
        <p>
          <button type="button" (click)="load()">Try again</button>
          <button type="button" class="quiet" (click)="closed.emit()">Close</button>
        </p>
      }
    }
        <form (submit)="$event.preventDefault(); go()" [attr.aria-label]="now.kind === 'ready' ? 'Code this line' : null" (keydown)="enter($event)">
          @if (now.kind === 'ready') {
          @let choice = choices();
          <div class="entered">
          @if (earlier(); as before) {
            <app-notice>{{ before }}</app-notice>
          }
          @if (changed(now.choices, now.parts); as words) {
            <p class="muted">{{ words }}</p>
          }
          @if (choice.matches.length) {
            @let sole = choice.matches.length === 1;
            <p class="muted">{{ sole ? 'One invoice or bill fits this line: ' + choice.names.get(choice.matches[0]!.id) + '.' : 'Two invoices or bills fit this line.' }}</p>
            @if (now.parts.length === 1 && !isPaying(now.parts[0]!.pays)) {
              @for (match of choice.matches; track match.id) {
                <p><button type="button" class="match" [disabled]="now.busy" (click)="pay(match.id)">{{ sole ? payWords(match.kind) : matchWords(choice.names.get(match.id)!) }}</button></p>
              }
            }
          }
          @if (offered(now.parts); as earlier) {
            <p><button type="button" class="quiet earlier" [disabled]="now.busy" (click)="repeat()">{{ offerWords(earlier) }}</button></p>
          }
          @if (billed(now.parts); as billed) {
            <app-notice>
              <span>{{ billed.words }}</span>
              @if (billed.refunded; as invoice) {
                <a [routerLink]="['/sales/invoices', invoice.id]" queryParamsHandling="preserve">Open invoice {{ invoice.number }}</a>
              }
            </app-notice>
            @if (now.parts.length === 1 && billed.account; as account) {
              <p><button type="button" [disabled]="now.busy" (click)="clear(account)">Use {{ account.label }}</button></p>
            }
          }
          @if (now.choices.transfers; as transfers) {
            @let hinted = hints(now.parts);
            @for (side of hinted.waiting; track side.line) {
              <app-notice>
                <span>{{ waitingWords(transfers, side) }}</span>
                <button type="button" class="use-transfer" [disabled]="now.busy" (click)="move(side)">Use this transfer</button>
              </app-notice>
            }
            @for (side of hinted.coded; track side.line) {
              <app-notice>{{ codedWords(transfers, side) }}</app-notice>
            }
          }
          <datalist [id]="listId">
            @for (each of choice.options; track each.label) {
              <option [value]="each.label"></option>
            }
          </datalist>
          @for (part of now.parts; track $index; let index = $index) {
            <fieldset [attr.data-part]="index" [disabled]="now.busy" [class.noted]="shareNote(now.parts, 0)">
              @if (now.parts.length > 1) {
                <legend>Part {{ index + 1 }}</legend>
              }
              <label class="pays">
                Account, invoice or bill
                <input #pays [attr.list]="listId" autocomplete="off" placeholder="Code or name" [value]="part.find" (input)="find(index, pays.value)" (change)="settle(index, part.find)" />
              </label>
              @let held = holds(part.pays);
              @let paid = held.length && part.payout !== homePayout ? part.payout : '';
              @if (held.length) {
                <label>
                  What did the gateway pay out?
                  <select #out (change)="paidOut(index, part.payout, out.value)">
                    <option value="" [selected]="!part.payout">Choose…</option>
                    <option [value]="homePayout" [selected]="part.payout === homePayout">{{ line().currency }}, as it arrived</option>
                    @for (each of held; track each) {
                      <option [value]="each" [selected]="each === part.payout">{{ currencyName(each) }}</option>
                    }
                  </select>
                </label>
              }
              @if (paid) {
                <label class="sum">
                  Taken out of the gateway, {{ paid }}, fee included
                  <input #taken inputmode="decimal" autocomplete="off" [value]="part.taken" (input)="store.change(index, { taken: taken.value })" />
                </label>
                <label class="sum">
                  Fee kept, {{ paid }}, if any
                  <input #fee inputmode="decimal" autocomplete="off" [value]="part.fee" (input)="store.change(index, { fee: fee.value })" />
                </label>
                @if (part.fee.trim()) {
                  <label>
                    Account for the fee
                    <select #feeAccount (change)="store.change(index, { feeAccount: feeAccount.value })">
                      <option value="" [selected]="!part.feeAccount">Choose…</option>
                      @for (each of feeAccounts(); track each.code) {
                        <option [value]="each.code" [selected]="each.code === part.feeAccount">{{ each.code }} {{ each.name }}</option>
                      }
                    </select>
                  </label>
                }
              }
              @let coded = now.choices.registered && !isPaying(part.pays) && !moves(part.pays) && (!paid || part.fee.trim());
              @if (coded) {
                <label>
                  {{ paid ? 'GST code of the fee' : 'GST code' }}
                  <select #tax class="tax" (change)="store.change(index, { tax: tax.value, reason: '', supplyInfo: '' })">
                    <option value="" [selected]="!part.tax">Choose…</option>
                    @for (each of taxCodes(paid); track each.code) {
                      <option [value]="each.code" [selected]="each.code === part.tax">{{ each.label }}</option>
                    }
                  </select>
                </label>
                @for (code of now.choices.taxCodes; track code.code) {
                  @if (code.code === part.tax && code.reasons.length) {
                    <label>
                      Reason
                      <select #reason class="reason" (change)="store.change(index, { reason: reason.value })">
                        <option value="" [selected]="!part.reason">Choose…</option>
                        @for (each of code.reasons; track each.code) {
                          <option [value]="each.code" [selected]="each.code === part.reason">{{ each.label }}</option>
                        }
                      </select>
                    </label>
                  }
                  @if (code.code === part.tax && code.code === 'import_tax') {
                    <p class="muted whole">This is for goods Customs charged GST on. Bought from overseas with no GST charged, such as an app? Choose Outside GST.</p>
                  }
                  @if (code.code === part.tax && code.supplyInfo) {
                    @let back = !paid && comesBack(line().amount, part.amount, line().decimals);
                    <label>
                      {{ back ? claimedQuestion : 'Tax invoice' }}
                      <select #held (change)="hold(index, held.value)">
                        <option value="" [selected]="!part.supplyInfo">{{ back ? 'Choose…' : 'Not said' }}</option>
                        <option value="held" [selected]="part.supplyInfo === 'held'">{{ back ? 'Yes' : 'Held' }}</option>
                        <option value="not_held" [selected]="part.supplyInfo === 'not_held'">{{ back ? 'No, I never had its tax invoice' : 'Not held' }}</option>
                      </select>
                    </label>
                    @if (back) {
                      <p class="muted whole">Bought before your books started here and GST never claimed? Choose Outside GST.</p>
                    }
                  }
                }
              }
              @let currency = abroad(part.pays);
              @let shareable = now.parts.length === 2 && index === 0 && takesShare(part);
              @let note = shareNote(now.parts, index);
              @if (!converting(now.parts)) {
              <div class="shared">
                <label class="sum">
                  {{ paid ? 'Amount that arrived' : shareable ? shareLabel : amountLabel(part.amount, now.parts.length, currency) }}
                  <input #amount inputmode="decimal" autocomplete="off" [attr.aria-describedby]="note ? listId + '-share-' + index : null" [value]="part.amount" (input)="store.change(index, { amount: amount.value })" (change)="shareable && store.share()" />
                </label>
                @if (now.parts.length === 1) {
                  <button type="button" [disabled]="now.busy" (click)="split()">Split</button>
                }
                @if (note) {
                  <span class="muted hung" [id]="listId + '-share-' + index">{{ note }}</span>
                }
              </div>
              }
              @if (currency) {
                <label class="sum">
                  Pays in {{ currency }}, {{ open(part.pays) }} open
                  <input #settles inputmode="decimal" autocomplete="off" [value]="part.settles" (input)="store.change(index, { settles: settles.value })" />
                </label>
              }
              @if (part.again) {
                <p class="muted whole">{{ againWords(part.again) }}</p>
              }
              @if (coded && part.filled && !part.again) {
                <p class="muted whole">{{ filledWords(part.filled) }}</p>
              }
            </fieldset>
          }
          @if (now.parts.length > 1) {
            <div class="bar">
              @if (now.parts.length === 2 && takesShare(now.parts[0]!) && !converting(now.parts)) {
                <button type="button" [disabled]="now.busy" (click)="store.share(true)">Use part 1 as a share</button>
              }
              @for (part of now.parts; track $index) {
                <button type="button" class="quiet" [disabled]="now.busy" (click)="store.remove($index)">Remove part {{ $index + 1 }}</button>
              }
            </div>
          }
          @if (converting(now.parts); as other) {
            @for (account of [other.code]; track account) {
              <app-conversion [line]="line()" [account]="other.code" [name]="other.name" (booked)="converted(other, $event)">
                <button type="button" class="quiet" (click)="closed.emit()">Close</button>
              </app-conversion>
            }
          } @else {
          <div class="about">
            <label class="pays">
              {{ payeeLabel() }}, if you want it kept
              <input #payee maxlength="200" autocomplete="off" [disabled]="now.busy" [value]="shownPayee(now)" (input)="store.describe({ payee: payee.value })" />
            </label>
            <label class="pays">
              Note, if any
              <input #note maxlength="500" autocomplete="off" [disabled]="now.busy" [value]="now.note" (input)="store.describe({ note: note.value })" />
            </label>
          </div>
          @if (now.problems.length) {
            <app-notice wrong>
              @for (problem of said(now.problems, now.waiting); track $index) {
                <span>{{ problem }}</span>
              }
              <app-chart-link [said]="now.problems" />
            </app-notice>
            @if (needsTransfers(now.problems)) {
              <app-add-transfers (added)="go()" />
            }
            @if (needsExchange(now.problems)) {
              <app-add-exchange />
            }
          }
          <app-final-year [date]="now.plan?.moved?.bookedOn ?? line().date" />
          @if (now.unrated; as missing) {
            <app-rate-link [currencies]="missing" [date]="line().date" />
          }
          @if (now.plan; as plan) {
            @if (plan.moved; as moved) {
              <app-notice>
                @for (words of movedWords(moved, plan.date); track $index) {
                  <span>{{ words }}</span>
                }
              </app-notice>
            }
            <app-booking caption="What will be booked" [entry]="plan.entry" [decimals]="line().decimals" aria-live="polite" />
            @if (plan.rate; as rate) {
              <p class="muted">{{ rateText(rate, plan) }}</p>
            }
            @if (plan.transfer; as transfer) {
              <p class="muted">{{ transferWords(transfer) }}</p>
            }
            @if (plan.contact; as contact) {
              <p class="muted">{{ payeeLabel() }} {{ contact.name }}{{ contact.id === null ? ', who is added to contacts' : '' }}.</p>
            }
            @for (each of plan.transfer ? [] : plan.tax; track $index) {
              <p class="muted">{{ taxed(each) }}</p>
            }
            @for (each of plan.paid; track $index) {
              <p class="muted">{{ paidText(each, plan, now.parts) }}</p>
            }
            @if (plan.exchange; as difference) {
              <p class="muted">{{ differenceWords(difference) }} on this line.</p>
            }
            @for (each of plan.warnings; track $index) {
              <app-notice>{{ each }}</app-notice>
            }
            @for (each of plan.hints; track $index) {
              <p class="muted">{{ each }}</p>
            }
          }
          }
          </div>
          }
          <ng-content />
          @if (now.kind === 'ready' && !converting(now.parts)) {
          <div class="actions">
            <button type="submit" class="go" [disabled]="now.busy">{{ !now.plan ? 'Show what will be booked' : now.plan.moved ? 'Book on ' + movedDay(now.plan.moved.bookedOn) : 'Book' }}</button>
            @if (now.parts.length > 1) {
              <button type="button" [disabled]="now.busy" (click)="split()">Add a part</button>
            }
            <button type="button" class="quiet" (click)="closed.emit()">Close</button>
          </div>
          }
        </form>
  `,
  styles: `
    :host {
      display: block;
      padding-block: var(--s3);
      font-weight: 400;
    }
    form {
      display: grid;
      grid-template-columns: minmax(0, 3fr);
      grid-template-rows: auto 1fr;
      grid-auto-columns: minmax(0, 2fr);
      gap: var(--s3) var(--s6);
    }
    form > * {
      grid-column: 1;
    }
    .entered,
    app-notice span {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    fieldset,
    .about {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: var(--s3);
      margin: 0;
      padding: 0;
      border: 0;
    }
    label {
      max-width: 100%;
    }
    select {
      max-width: 100%;
    }
    .pays {
      flex: 1 1 14rem;
      max-width: 24rem;
    }
    .pays input {
      width: 100%;
    }
    .whole {
      flex: 1 0 100%;
    }
    .sum input {
      width: 10rem;
      text-align: right;
    }
    .shared {
      position: relative;
      display: flex;
      align-items: end;
      gap: var(--s1);
      max-width: 100%;
    }
    .noted > .shared {
      margin-bottom: 1.5rem;
    }
    @media (min-width: 40rem) {
      .noted > :not(legend) {
        margin-bottom: 1.5rem;
      }
    }
    .hung {
      position: absolute;
      top: 100%;
      left: 0;
      width: 10rem;
      text-align: right;
      font-size: var(--label);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      align-self: start;
      gap: var(--s3);
    }
  `,
})
export class EntryComponent implements OnInit {
  readonly line = input.required<Line>();
  readonly takeFocus = input(true);
  readonly typed = input.required<Map<string, Typed>>();
  readonly booked = input.required<(id: string, made: Made) => void>();
  readonly gone = input.required<(id: string, why: string) => void>();
  readonly closed = output<void>();
  protected store!: EntryStore;
  protected readonly listId = `pays-${entries++}`;
  protected readonly choices = computed(() => {
    const now = this.store.state();
    if (now.kind !== 'ready') return { matches: [], options: [], names: new Map<string, string>() };
    const fits = fitting(now.choices, this.line());
    return { matches: matching(now.choices, this.line()), options: options(now.choices, fits, this.line()), names: namesOf(now.choices) };
  });
  protected readonly earlier = computed(() => {
    const now = this.store.state();
    if (now.kind !== 'ready' || !now.choices.earlier) return '';
    const session = this.#session.state();
    const zone = session.kind === 'signed-in' ? session.session.timeZone : 'UTC';
    return earlierText(now.choices.earlier, fromEarlier(now.choices, this.line())?.lost ?? [], zone, new Date().getFullYear());
  });
  protected readonly payWords = payWords;
  protected readonly matchWords = matchWords;
  protected readonly needsTransfers = pointsToTransfers;
  protected readonly needsExchange = pointsToExchange;
  protected readonly movedWords = movedWords;
  protected readonly movedDay = movedDay;
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  #gaveUp?: Signal<boolean>;

  ngOnInit(): void {
    this.store = new EntryStore(this.#api, this.line(), this.typed());
    this.#gaveUp = runInInjectionContext(this.#injector, () => lookAgain(() => this.#waiting(), () => void this.#askAgain()));
    this.load();
  }

  protected said(problems: readonly string[], waiting: boolean | undefined): readonly string[] {
    return stillWaiting(problems, waiting, !!this.#gaveUp?.());
  }

  #waiting(): boolean | undefined {
    const now = this.store.state();
    return now.kind !== 'ready' || now.busy ? undefined : !!now.waiting;
  }

  async #askAgain(): Promise<void> {
    const gone = this.gone();
    const outcome = await this.store.go();
    if (typeof outcome !== 'string' && 'gone' in outcome) gone(this.line().id, outcome.gone);
  }

  protected load(): void {
    void this.store.load().then(() => {
      if (this.takeFocus()) this.#focus(this.#firstField());
    });
  }

  protected split(): void {
    this.store.split();
    this.#focus(firstFields.pays);
  }

  #firstField(): EarlierField | (typeof firstFields)[keyof typeof firstFields] {
    const now = this.store.state();
    const before = now.kind === 'ready' ? earlierFocus(now.choices, this.line(), now.parts) : undefined;
    if (before) return before;
    const offer = now.kind === 'ready' ? soleOffer(now.choices, this.line(), now.parts) : undefined;
    return firstFields[offer ?? firstAsked(now)];
  }

  protected changed(choices: CodingChoices, parts: readonly Entered[]): string {
    return changedText(leftByChange(choices, this.line(), parts), this.line().decimals);
  }

  protected async go(): Promise<void> {
    const state = this.store.state();
    if (state.kind === 'ready' && this.converting(state.parts)) return;
    const done = this.booked();
    const gone = this.gone();
    const { id } = this.line();
    const outcome = await this.store.go();
    if (outcome === 'stays') this.#focus('app-add-transfers button, button[type="submit"]');
    else if ('booked' in outcome) done(id, outcome.booked);
    else gone(id, outcome.gone);
  }

  protected converting(parts: readonly Entered[]) {
    const now = this.store.state();
    const pays = parts.length === 1 ? parts[0]!.pays : undefined;
    if (now.kind !== 'ready' || !pays || !('transfer' in pays)) return undefined;
    const other = now.choices.transfers?.accounts.find(({ code }) => code === pays.transfer);
    return other && other.currency !== this.line().currency ? other : undefined;
  }

  protected converted(other: { readonly code: string; readonly name: string }, state: Made['state']): void {
    this.booked()(this.line().id, { payee: this.line().text, to: `${other.code} ${other.name}`, state });
  }

  protected enter(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || !(event.target as Element).closest('.entered, .actions')) return;
    const chosen = event.target instanceof HTMLSelectElement && !(event.shiftKey || event.ctrlKey || event.altKey || event.metaKey);
    if (!event.repeat && !chosen) return;
    event.preventDefault();
    if (!event.repeat) void this.go();
  }

  protected rateText(rate: AppliedRate, plan: CodingPlan): string {
    const line = plan.amount.currency;
    const home = plan.entry.find((each) => each.amount.currency !== line)?.amount.currency;
    return exchangeText(rate, line, home, new Date().getFullYear());
  }

  protected readonly shownPayee = payeeName;

  protected readonly homePayout = homePayout;

  protected readonly currencyName = currencyName;

  protected paidOut(index: number, before: string, payout: string): void {
    this.store.change(index, paidOutChange(before, payout));
  }

  protected holds(pays: Entered['pays']): readonly string[] {
    const now = this.store.state();
    if (now.kind !== 'ready' || this.line().amount < 0n || !pays || !('account' in pays)) return [];
    return now.choices.accounts.find((account) => account.code === pays.account)?.holds ?? [];
  }

  protected feeAccounts() {
    const now = this.store.state();
    return now.kind === 'ready' ? now.choices.accounts.filter((account) => account.role === null) : [];
  }

  protected taxCodes(paid: string) {
    const now = this.store.state();
    const all = now.kind === 'ready' ? now.choices.taxCodes : [];
    return paid ? all.filter((each) => each.direction !== 'sale') : all;
  }

  protected abroad(pays: Entered['pays']): string | undefined {
    return pays && 'document' in pays ? pays.currency : undefined;
  }

  protected open(pays: Entered['pays']): string {
    const now = this.store.state();
    if (now.kind !== 'ready' || !pays || !('document' in pays)) return '';
    const document = documentsOf(now.choices).find((each) => each.id === pays.document);
    return document ? formatFigure(document.outstanding.amount, foreignDecimals) : '';
  }

  protected readonly takesShare = takesShare;

  protected readonly shareLabel = 'Amount, or a share such as 70%';

  protected shareNote(parts: readonly Entered[], index: number): string {
    const [first, rest] = parts;
    if (parts.length !== 2 || !first?.share) return '';
    const { amount } = this.line();
    if (index === 0) return `${first.share} of ${this.money(String(amount < 0n ? -amount : amount))}`;
    return rest!.typed ? '' : 'The rest';
  }

  protected amountLabel(amount: string, parts: number, currency: string | undefined): string {
    const words = currency ? `Amount in ${this.line().currency}` : 'Amount';
    return parts > 1 || amount.startsWith('-') ? `${words}, minus goes the other way` : words;
  }

  protected paidText(row: CodingPlan['paid'][number], plan: CodingPlan, parts: readonly Entered[]): string {
    const pays = parts[row.row - 1]?.pays;
    const known = !row.number && pays && 'document' in pays ? this.choices().names.get(pays.document) : undefined;
    const paid = { ...row, ...(known && { name: `${known[0]!.toLowerCase()}${known.slice(1)}` }) };
    const { amount, currency } = paid.amount;
    const home = plan.amount.currency;
    const difference = paid.exchange ? ` ${this.differenceWords(paid.exchange)}.` : '';
    if (currency === home) return `${settledText(paid, amount, this.line().decimals)}${difference && `.${difference}`}`;
    const typed = typedAmount(parts[paid.row - 1]?.amount ?? '', this.line().decimals) ?? 0n;
    return paidAbroadText(paid, BigInt(amount), currency, typed, home, this.line().decimals) + difference;
  }

  protected differenceWords(difference: NonNullable<CodingPlan['exchange']>): string {
    return differenceText(difference, this.line().decimals);
  }

  protected payeeLabel(): string {
    return this.line().amount < 0n ? 'Paid to' : 'Received from';
  }

  protected money(amount: string): string {
    return formatFigure(amount, this.line().decimals);
  }

  protected taxed({ code, tax, net }: CodingPlan['tax'][number]): string {
    return taxedText(this.label(code), { code, tax: tax.amount, net: net.amount }, this.line().amount < 0n, this.line().decimals);
  }

  protected label(code: string): string {
    const now = this.store.state();
    return (now.kind === 'ready' && now.choices.taxCodes.find((each) => each.code === code)?.label) || code;
  }

  protected pay(id: string): void {
    const { label, pays } = this.choices().options.find(({ pays }) => 'document' in pays && pays.document === id)!;
    this.store.change(0, { find: label, pays });
    this.#focus('button[type="submit"]');
  }

  protected moves(pays: Entered['pays']): boolean {
    return pays !== undefined && 'transfer' in pays;
  }

  protected hints(parts: readonly Entered[]) {
    const now = this.store.state();
    return now.kind === 'ready' ? transferHints(now.choices, this.line(), parts) : { waiting: [], coded: [] };
  }

  protected move({ account, line }: { readonly account: string; readonly line: string }): void {
    const now = this.store.state();
    if (now.kind !== 'ready') return;
    const { label } = transferOptions(now.choices, this.line().amount).find(({ code }) => code === account)!;
    this.store.change(0, { find: label, pays: { transfer: account, other: line } });
    this.#focus('button[type="submit"]');
  }

  protected waitingWords(transfers: Transfers, side: Transfers['waiting'][number]): string {
    return waitingSideText(transfers, side, this.line().amount, new Date().getFullYear());
  }

  protected codedWords(transfers: Transfers, side: Transfers['coded'][number]): string {
    return codedSideText(transfers, side, new Date().getFullYear());
  }

  protected transferWords(transfer: NonNullable<CodingPlan['transfer']>): string {
    return transferPlanText(transfer, new Date().getFullYear());
  }

  protected billed(parts: readonly Entered[]) {
    const now = this.store.state();
    return now.kind === 'ready' ? billedNote(now.choices, this.line(), parts) : undefined;
  }

  protected clear({ label, pays }: Option): void {
    const now = this.store.state();
    const outside = now.kind === 'ready' && now.choices.taxCodes.some(({ code }) => code === 'outside');
    this.store.change(0, { find: label, pays, ...(outside && { tax: 'outside', reason: '', supplyInfo: '' }) });
    this.#focus('button[type="submit"]');
  }

  protected find(index: number, text: string): void {
    this.store.change(index, { find: text, pays: found(this.choices().options, text)?.pays });
  }

  protected settle(index: number, text: string): void {
    const option = found(this.choices().options, text);
    if (option && option.label !== text) this.store.change(index, { find: option.label, pays: option.pays });
  }

  protected offered(parts: readonly Entered[]) {
    const now = this.store.state();
    return now.kind === 'ready' ? offered(now.choices, this.line(), parts) : undefined;
  }

  protected offerWords(earlier: { readonly date: string; readonly text: string; readonly account: string }): string {
    return offerText(earlier, new Date().getFullYear());
  }

  protected repeat(): void {
    this.store.repeat();
    this.#focus(this.#firstField());
  }

  protected againWords(from: { readonly date: string; readonly text: string }): string {
    return againText(from, new Date().getFullYear());
  }

  protected filledWords(from: FilledFrom): string {
    return filledText(from, new Date().getFullYear());
  }

  protected readonly claimedQuestion = claimedQuestion;

  protected readonly comesBack = comesBack;

  protected hold(index: number, value: string): void {
    this.store.change(index, { supplyInfo: value === 'held' || value === 'not_held' ? value : '' });
  }

  protected isPaying(pays: object | undefined): boolean {
    return pays !== undefined && 'document' in pays;
  }

  next(): void {
    const asked = stillAsked(this.store.state());
    const selector = asked ? firstFields[asked] : this.#firstField();
    afterNextRender(() => {
      const held = document.activeElement;
      if (held === document.body || held?.hasAttribute('data-files')) this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
    }, { injector: this.#injector });
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
