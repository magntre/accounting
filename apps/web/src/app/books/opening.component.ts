import { afterNextRender, Component, computed, ElementRef, inject, signal, Injector, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import type { ApiError } from '../api.ts';
import { API, SESSION } from '../services.ts';
import type { BankAccountView } from '../../../../../libs/api/src/routes.ts';
import { bankAccounts } from '../bank/bank-api.ts';
import { OpeningLinesComponent } from './opening-lines.component.ts';
import type { GstSource } from '../../../../../libs/api/src/routes.ts';
import { OpeningStore } from './opening-state.ts';
import { OpeningTypedComponent } from './opening-typed.component.ts';
import { OpeningColumnsComponent } from './opening-columns.component.ts';
import { asked, split, unanswered, answeredFor, type AnswerChange, type Answers } from './opening-gateway.ts';
import { OpeningGatewayComponent } from './opening-gateway.component.ts';
import { readGateways } from './gateways-api.ts';
import { firstChoice, isOurFile, ourFile, readBalances, theirProblem, unfinished, type Balance, type Choice, type Money } from './opening-file.ts';
import { fileRows, type FileRow } from '../bank/file-columns.ts';
import { unread } from './chart-file.ts';
import { largestFile } from './books-api.ts';
import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import { typedProblem, typedWords } from './opening-typed.ts';
import { difference, entryWords, gstMove, gstMoved, gstProblem, gstShut, mayEnter, neverSent, problem, rowProblem, stateWords } from './opening-texts.ts';
import { journalSession } from '../journals/session.ts';
import { refusalWords } from '../journals/journals-texts.ts';
import { askServer, codeToTell } from '../../../../../libs/api/src/refusals.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';
import { lookAgain } from '../look-again.ts';

@Component({
  selector: 'app-opening',
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [FinalYearComponent, NoticeComponent, OpeningGatewayComponent, OpeningColumnsComponent, OpeningLinesComponent, OpeningTypedComponent, PageComponent, ChartLinkComponent, RouterLink],
  template: `
    @let now = store.entry();
    @let step = store.booking();
    @let busy = step.kind === 'checking' || step.kind === 'booking';
    <app-page heading="Opening balances">
      @if (now.kind === 'loading') {
        <p class="muted" role="status">Loading opening balances…</p>
      } @else if (now.kind === 'failed') {
        <app-notice wrong>
          The opening balances could not be loaded.
          @if (now.error.status === 0) {
            The app is not answering. Check your connection.
          }
          @if (now.error.requestId) {
            Reference: {{ now.error.requestId }}
          }
        </app-notice>
        <p><button type="button" (click)="store.load()">Try again</button></p>
      } @else {
        @if (now.entry; as entry) {
          <div class="entry" tabindex="-1">
            <app-notice [wrong]="!entry.reversed && (entry.state === 'refused' || entry.state === 'conflicted')">
              {{ stateWords(entry) }}, as at the end of {{ day(entry.date) }}. {{ entryWords(entry, now.sends) }}
              @if (entry.refusal) {
                Why: {{ why(entry.refusal) }}. {{ tell(entry.refusal) }}
              }
            </app-notice>
          </div>
          @if (entry.state === 'pending') {
            <button type="button" (click)="store.load()">Look again</button>
          }
          <app-opening-lines [lines]="entry.lines" [names]="now.names" [decimals]="decimals()" />
          @if (entry.state === 'booked' && !entry.reversed && mayCorrect) {
            <p><a routerLink="/settings/opening/correct">Correct the opening balances</a></p>
          }
          @for (one of now.corrected; track one.at) {
            <p class="muted">Corrected by {{ one.by }} on {{ correctedOn(one.at) }}: {{ one.reason }}</p>
          }
        } @else {
          <p>Not entered yet.</p>
        }
        @if (mayEnter(now.entry)) {
          @if (!now.sends) {
            <app-notice wrong>{{ neverSent }}</app-notice>
          }
          <form (submit)="check($event, date, chosen)">
            <label>
              Balances as at the end of
              <input #date type="date" [value]="asAt()" [disabled]="busy" (input)="asAt.set(date.value); missing.set(''); store.forget()" />
            </label>
            <app-final-year [date]="asAt()" />
            <label>
              Balances file (CSV)
              <input #chosen type="file" accept=".csv,text/csv" [disabled]="busy" (change)="choose(chosen)" />
            </label>
            <p class="muted">
              A file whose first row is <code>code,debit,credit</code>, or <code>code,debit,credit,currency,home_value</code> with money in US dollars or
              euros, is read as it is. With other headings, such as a trial balance from the old system, you say which columns to read. Checking changes
              nothing.
            </p>
            @if (gateways()?.size === 0) {
              <p class="muted">{{ chooseGateway }} <app-chart-link [said]="chooseGateway" /></p>
            }
            @if (theirs(); as rows) {
              <app-opening-columns [rows]="rows" [accounts]="now.accounts" [money]="money()" [foreign]="foreign()" [date]="asAt()" [choice]="choice()!" (choiceChange)="change($event)" />
              @for (balance of held(); track balance.row) {
                <app-opening-gateway
                  [name]="named(balance.code, now.names)"
                  [row]="balance.debit"
                  [money]="money()"
                  [date]="asAt()"
                  [day]="asAtWords()"
                  [busy]="busy"
                  [answer]="answers()[balance.code] ?? {}"
                  (answered)="answer(balance.code, $event)"
                />
              }
            }
            @if (amiss(); as said) {
              <app-notice wrong>{{ said }}</app-notice>
            }
            @if (missing()) {
              <app-notice wrong>{{ missing() }}</app-notice>
            }
            <button type="submit" [disabled]="busy || reading() || waiting()">Check file</button>
          </form>
          <app-opening-typed
            [accounts]="now.accounts"
            [busy]="busy"
            [gateways]="gateways()"
            [gatewaysFailed]="gatewaysFailed()"
            [date]="asAt()"
            [day]="asAtWords()"
            (changed)="missing.set(''); store.forget()" (checked)="checkTyped($event, date)"
          />
        }
        @let settling = store.settling();
        @if (now.gst; as gst) {
          <section aria-label="GST on unpaid invoices and bills">
            <h2>GST on unpaid invoices and bills</h2>
            @if ('needs' in gst) {
              <app-notice wrong>{{ needs(gst.needs) }} <app-chart-link [said]="needs(gst.needs)" /></app-notice>
            } @else {
              @let words = gstMove(gst, now.names, decimals());
              <p>{{ words.found }}</p>
              <fieldset>
                <legend>{{ words.question }}</legend>
                <label class="check"><input type="radio" name="gst-from" [checked]="from() === 'tax'" (change)="from.set('tax')" /> Yes, move it from there</label>
                <label class="check"><input type="radio" name="gst-from" [checked]="from() === 'opening_balances'" (change)="from.set('opening_balances')" /> No, take it from Opening balances</label>
              </fieldset>
              @if (words.none) {
                <p>{{ words.none }}</p>
              }
              <p>{{ words.move }}</p>
              <table class="rows stack" role="table">
                <thead role="rowgroup">
                  <tr role="row"><th role="columnheader" scope="col">Account</th><th role="columnheader" scope="col" class="amount">Now</th><th role="columnheader" scope="col" class="amount">If yes</th><th role="columnheader" scope="col" class="amount">If no</th></tr>
                </thead>
                <tbody role="rowgroup">
                  @for (row of words.rows; track row.account) {
                    <tr role="row"><th role="rowheader" scope="row">{{ row.account }}</th><td role="cell" class="amount" data-label="Now">{{ row.now }}</td><td role="cell" class="amount" data-label="If yes">{{ row.yes }}</td><td role="cell" class="amount" data-label="If no">{{ row.no }}</td></tr>
                  }
                </tbody>
              </table>
              <p class="muted">The GST here counts each invoice and bill in full. The GST account check takes off what was paid on them by that day.</p>
              <p class="muted">Check first that every unpaid invoice and bill is entered.</p>
              @if (gstShut(gst); as shut) {
                <app-notice wrong>{{ shut }}</app-notice>
              } @else {
                <button class="go" type="button" [disabled]="!from() || settling.kind === 'sending'" (click)="settle(gst.difference.amount)">{{ words.button }}</button>
              }
            }
          </section>
        }
        @if (now.moved; as moved) {
          <section aria-label="Moved GST on unpaid invoices and bills">
            <p>{{ gstMoved(moved, now.names, decimals()) }}</p>
            @if (gstShut(moved); as shut) {
              <app-notice wrong>{{ shut }}</app-notice>
            } @else {
              <button type="button" [disabled]="settling.kind === 'sending'" (click)="store.takeBack(moved.key)">Take the move back</button>
            }
          </section>
        }
        @if (settling.kind === 'failed') {
          <app-notice wrong>{{ gstProblem(settling.error) }}</app-notice>
        } @else if (settling.kind === 'done' && settling.back) {
          <app-notice>Taken back.</app-notice>
        } @else if (settling.kind === 'done' && !now.gst) {
          <app-notice>Moved. These invoices and bills can be paid and credited.</app-notice>
        }
        <div class="outcome" tabindex="-1">
          @switch (step.kind) {
            @case ('checking') {
              <p class="muted" role="status">Checking the file…</p>
            }
            @case ('checked') {
              <app-notice>{{ difference(step.plan, decimals()) }} Nothing is booked yet. A booked entry cannot be changed.</app-notice>
              <app-opening-lines caption="To be booked: " [lines]="step.plan.lines" [names]="now.names" [decimals]="decimals()" />
              <button class="go" type="button" (click)="confirm()">Book opening balances</button>
            }
            @case ('booking') {
              <p class="muted" role="status">Booking…</p>
            }
            @case ('failed') {
              <app-notice wrong>
                {{ typed() ? typedFailure(step.step, step.error) : problem(step.step, step.error) }}
                @if (step.error.requestId) {
                  Reference: {{ step.error.requestId }}
                }
              </app-notice>
              <ul>
                @for (detail of step.error.details.slice(0, 20); track $index) {
                  @let said = typed() ? typedProblem(detail, typed()!, now.names) : reason(detail);
                  <li>{{ said }} <app-chart-link [said]="said" /></li>
                }
              </ul>
              @if (step.error.details.length > 20) {
                <p>And {{ step.error.details.length - 20 }} more.</p>
              }
            }
          }
        </div>
      }
    </app-page>
  `,
  styles: `
    form,
    section,
    .outcome {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    .outcome {
      align-items: stretch;
    }
    ul {
      margin: 0;
    }
    ul:empty {
      display: none;
    }
    button {
      align-self: start;
    }
    .rows {
      align-self: stretch;
    }
  `,
})
export class OpeningComponent {
  protected readonly store = new OpeningStore(inject(API));
  protected readonly missing = signal('');
  protected readonly asAt = signal('');
  protected readonly stateWords = stateWords;
  protected readonly why = refusalWords;
  protected readonly tell = (refusal: string) => codeToTell(refusal) || askServer;
  protected readonly gstMove = gstMove;
  protected readonly gstMoved = gstMoved;
  protected readonly from = signal<GstSource | null>(null);
  protected readonly gstProblem = gstProblem;
  protected readonly gstShut = gstShut;
  protected readonly needs = booksNeedSentence;
  protected readonly entryWords = entryWords;
  protected readonly mayEnter = mayEnter;
  protected readonly neverSent = neverSent;
  protected readonly difference = difference;
  protected readonly problem = problem;
  protected readonly rowProblem = rowProblem;
  protected readonly typedProblem = typedProblem;
  protected readonly typed = signal<readonly string[] | null>(null);
  readonly #session = inject(SESSION);
  protected readonly mayCorrect = journalSession().may('opening.book');
  protected readonly decimals = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.decimals : 0;
  });
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  protected readonly theirs = signal<readonly FileRow[] | null>(null);
  protected readonly choice = signal<Choice | undefined>(undefined);
  protected readonly reading = signal(false);
  protected readonly refused = signal<string | null>(null);
  protected readonly money = computed((): Money => {
    const now = this.#session.state();
    return { currency: now.kind === 'signed-in' ? now.session.currency : '', decimals: this.decimals() };
  });
  readonly #banks = signal<readonly Partial<BankAccountView>[] | null>(null);
  protected readonly foreign = computed(() => new Map((this.#banks() ?? []).flatMap(({ code, currency }) => (code && currency && currency !== this.money().currency ? [[code, currency] as const] : []))));
  readonly #banksFailed = signal(false);
  protected readonly gateways = signal<ReadonlySet<string> | undefined>(undefined);
  protected readonly gatewaysFailed = signal(false);
  protected readonly answers = signal<Answers>({});
  protected readonly chooseGateway = 'If a payment gateway held money for you that day, choose its account first under Settings, Payment gateways.';
  protected readonly asAtWords = computed(() => (this.asAt() ? formatDay(this.asAt(), 0) : 'the day of these balances'));
  readonly #taken = computed(() => {
    const rows = this.theirs();
    const now = this.store.entry();
    return rows && now.kind === 'ready' ? readBalances(rows, this.choice()!, now.accounts, this.money(), this.foreign()).balances : [];
  });
  protected readonly held = computed(() => asked(this.#taken(), this.gateways() ?? new Set()));
  protected readonly waiting = computed(() => !!this.theirs() && ((!this.#banks() && !this.#banksFailed()) || (!this.gateways() && !this.gatewaysFailed())));
  protected readonly amiss = computed(() => {
    const rows = this.theirs();
    const now = this.store.entry();
    if (rows && this.#banksFailed()) return 'The bank accounts could not be read, so this file cannot be checked. Reload the page, or type the balances below.';
    if (rows && this.gatewaysFailed()) return 'The payment gateway accounts could not be read, so this file cannot be checked. Reload the page.';
    if (!rows || now.kind !== 'ready') return this.refused();
    return unfinished(rows, this.choice()!, now.accounts, this.money(), this.foreign()) ?? this.#unanswered(now.names);
  });
  #sent: readonly Balance[] | null = null;
  #picked = 0;

  private readonly typing = viewChild(OpeningTypedComponent);

  mayLeave(): boolean {
    return !this.typing()?.unsaved() || confirm('What you typed is not saved. Go on without it?');
  }

  protected unload(event: Event): void {
    if (this.typing()?.unsaved()) event.preventDefault();
  }

  constructor() {
    void this.store.load();
    void bankAccounts(inject(API)).then(
      (banks) => this.#banks.set(banks),
      () => this.#banksFailed.set(true),
    );
    void readGateways(inject(API)).then(
      ({ accounts }) => this.gateways.set(new Set(accounts.filter(({ clearing }) => clearing).map(({ code }) => code))),
      () => this.gatewaysFailed.set(true),
    );
    lookAgain(
      () => {
        const now = this.store.entry();
        return now.kind === 'ready' ? now.entry?.state === 'pending' : undefined;
      },
      () => void this.store.refresh(),
    );
  }

  protected correctedOn(at: string): string {
    const now = this.#session.state();
    const timeZone = now.kind === 'signed-in' ? now.session.timeZone : 'UTC';
    return formatDay(new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(at)), 0);
  }

  protected day(date: string): string {
    return formatDay(date, 0);
  }

  protected async check(event: Event, date: HTMLInputElement, chosen: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const file = chosen.files?.[0];
    this.missing.set(!date.value ? 'Give the day the balances are at first.' : file ? '' : 'Choose a file first.');
    if (!date.value) return date.focus();
    if (!file) return chosen.focus();
    if (this.reading() || this.waiting() || this.amiss()) return;
    this.typed.set(null);
    const rows = this.theirs();
    const now = this.store.entry();
    this.#sent = rows && now.kind === 'ready' ? split(this.#taken(), this.gateways() ?? new Set(), this.answers(), this.money()) : null;
    await this.store.check(this.#sent ? ourFile(this.#sent, this.money()) : file, date.value);
    this.#showOutcome('.outcome');
  }

  protected async choose(chosen: HTMLInputElement): Promise<void> {
    const picked = ++this.#picked;
    this.missing.set('');
    this.store.forget();
    this.theirs.set(null);
    this.refused.set(null);
    this.reading.set(false);
    const file = chosen.files?.[0];
    if (!file) return;
    if (file.size > largestFile) return this.refused.set('The file is over 256 KB, the most a balances file can be. Nothing was sent.');
    this.reading.set(true);
    const bytes = await file.arrayBuffer().catch(() => null);
    if (picked !== this.#picked) return;
    this.reading.set(false);
    const rows = bytes && fileRows(new Uint8Array(bytes));
    this.refused.set(unread(rows));
    if (this.refused() || !rows || isOurFile(rows)) return;
    this.answers.set({});
    const before = this.choice();
    this.choice.set(firstChoice(rows, before && { ...before, accounts: {}, held: {} }));
    this.theirs.set(rows);
  }

  protected change(choice: Choice): void {
    this.choice.set(choice);
    this.store.forget();
  }

  protected named(code: string, names: ReadonlyMap<string, string>): string {
    return `${code} ${names.get(code) ?? ''}`;
  }

  protected answer(code: string, change: AnswerChange): void {
    this.answers.update((now) => answeredFor(now, code, change));
    this.store.forget();
  }

  #unanswered(names: ReadonlyMap<string, string>): string | null {
    for (const { code, debit } of this.held()) {
      const wrong = unanswered(this.named(code, names), this.answers()[code] ?? {}, debit, this.money(), this.asAtWords());
      if (wrong) return wrong;
    }
    return null;
  }

  protected reason(detail: ErrorDetail): string {
    return this.#sent ? theirProblem(detail, this.#sent) : rowProblem(detail);
  }

  protected async checkTyped({ file, codes }: { file: Blob; codes: readonly string[] }, date: HTMLInputElement): Promise<void> {
    this.missing.set(date.value ? '' : 'Give the day the balances are at first.');
    if (!date.value) return date.focus();
    this.typed.set(codes);
    this.#sent = null;
    await this.store.check(file, date.value);
    this.#showOutcome('.outcome');
  }

  protected typedFailure(step: 'check' | 'book', error: ApiError): string {
    return typedWords(problem(step, error));
  }

  protected async settle(difference: string): Promise<void> {
    const from = this.from();
    if (!from) return;
    this.from.set(null);
    await this.store.settle(difference, from);
  }

  protected async confirm(): Promise<void> {
    await this.store.confirm();
    this.#showOutcome(this.store.booking().kind === 'booked' ? '.entry' : '.outcome');
  }

  #showOutcome(selector: '.entry' | '.outcome'): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
