import { afterNextRender, Component, computed, ElementRef, inject, Injector, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import type { BankAccountView } from '../../../../../libs/api/src/routes.ts';
import { bankAccounts } from '../bank/bank-api.ts';
import { fileRows, type FileRow } from '../bank/file-columns.ts';
import { FinalYearComponent } from '../final-year.ts';
import { API, SESSION } from '../services.ts';
import { NoAuthenticatorComponent } from '../settings/no-authenticator.component.ts';
import { largestFile } from './books-api.ts';
import { unread } from './chart-file.ts';
import { OpeningColumnsComponent } from './opening-columns.component.ts';
import { firstChoice, isOurFile, readBalances, unfinished, type Choice, type Money } from './opening-file.ts';
import { typedAccounts } from './opening-typed.ts';
import { CorrectionStore } from './opening-correction-state.ts';
import { balanceLines, bookedLines, balancingWords, changeRows, correctionProblem, correctionProblems, droppedWords, ourLines, reconciledWords, sideWords, type Line } from './opening-correction.ts';

type Box = 'debit' | 'credit' | 'home';

const offered = ['USD', 'EUR'];

@Component({
  selector: 'app-opening-correction',
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [FinalYearComponent, NoAuthenticatorComponent, NoticeComponent, OpeningColumnsComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Correct the opening balances">
      @let now = store.booked();
      @let step = store.step();
      @if (now.kind === 'loading') {
        <p class="muted" role="status">Loading opening balances…</p>
      } @else if (now.kind === 'failed') {
        @if (problem(now.error, zone(), 'load'); as why) {
          <app-notice wrong>{{ why }}</app-notice>
        }
        @for (said of problems(now.error, [], names()); track $index) {
          <app-notice wrong>{{ said }}</app-notice>
        }
        <p><a routerLink="/settings/opening">Back to Opening balances</a></p>
      } @else if (step.kind === 'done') {
        <app-notice class="said" tabindex="-1">Saved. The entry that cancels the old one and the new entry go to the books by themselves, which may take up to ten minutes. Opening balances shows when they are booked.</app-notice>
        <p><a routerLink="/settings/opening">Back to Opening balances</a></p>
      } @else {
        <p>
          These are the opening balances as booked. Type over what has changed, or read a file. Nothing booked is removed: a second entry
          cancels the old one, and the new one is booked beside it.
        </p>
        <p class="muted">
          If a payment gateway held US dollars or euros that day and was entered in {{ money().currency }}, lower its line to what was left
          and add a line for the dollars or euros.
        </p>
        <form (submit)="check($event)">
          <label>
            Balances as at the end of
            <input #day type="date" [value]="date()" [disabled]="store.busy()" (input)="dated(day.value)" />
          </label>
          <app-final-year [date]="date()" />
          <label>
            Read a balances file (CSV) into the lines below
            <input #chosen type="file" accept=".csv,text/csv" [disabled]="store.busy()" (change)="choose(chosen)" />
          </label>
          <p class="muted">A file replaces every line. An account that is not in it goes to {{ nothing() }}.</p>
          @if (banksUnread()) {
            <app-notice wrong>The bank accounts could not be read, so a file with its own headings is not read. Reload the page.</app-notice>
          }
          @if (refused()) {
            <app-notice wrong>{{ refused() }}</app-notice>
          }
          @if (theirs(); as rows) {
            <app-opening-columns [rows]="rows" [accounts]="now.accounts" [money]="money()" [foreign]="foreign()" [date]="date()" [choice]="choice()!" (choiceChange)="choice.set($event)" />
            @if (amiss(); as said) {
              <app-notice wrong>{{ said }}</app-notice>
            }
            <button type="button" [disabled]="!!amiss() || store.busy()" (click)="take()">Put these in the lines</button>
          }
          <div class="line heads" aria-hidden="true">
            <span class="debit">Debit</span>
            <span class="credit">Credit</span>
            <span class="worth">Worth in {{ money().currency }}</span>
          </div>
          @for (line of lines(); track $index) {
            <div class="line" role="group" [attr.aria-label]="named(line)" [attr.data-line]="$index">
              <span class="name">{{ named(line) }}</span>
              <label class="debit"><span class="word">Debit</span> <input #debit inputmode="decimal" autocomplete="off" [value]="line.debit" [disabled]="store.busy()" (input)="type($index, 'debit', debit.value)" /></label>
              <label class="credit"><span class="word">Credit</span> <input #credit inputmode="decimal" autocomplete="off" [value]="line.credit" [disabled]="store.busy()" (input)="type($index, 'credit', credit.value)" /></label>
              @if (line.currency) {
                <label class="worth"><span class="word">Worth in {{ money().currency }}</span> <input #worth inputmode="decimal" autocomplete="off" [value]="line.home" [disabled]="store.busy()" (input)="type($index, 'home', worth.value)" /></label>
              }
            </div>
          }
          <fieldset class="pair">
            <legend>Add a line</legend>
            <label>
              Account
              <select #account (change)="unchosen.set(false)">
                <option value="">Choose an account</option>
                @for (one of choices(); track one.code) {
                  <option [value]="one.code">{{ one.code }} {{ one.name }}</option>
                }
              </select>
            </label>
            <label>
              Currency
              <select #currency>
                <option value="">{{ money().currency }}</option>
                @for (one of currencies(); track one) {
                  <option [value]="one">{{ one }}</option>
                }
              </select>
            </label>
            <button type="button" [disabled]="store.busy()" (click)="add(account.value, currency.value)">Add line</button>
            @if (unchosen()) {
              <app-notice wrong>Choose an account.</app-notice>
            }
          </fieldset>
          <button type="submit" [disabled]="store.busy() || step.kind === 'checking'">Check changes</button>
        </form>
        <div class="outcome" tabindex="-1">
          @switch (step.kind) {
            @case ('checking') {
              <p class="muted" role="status">Checking…</p>
            }
            @case ('planned') {
              <table class="rows stack" role="table">
                <caption class="muted">What changes. Nothing is booked yet.</caption>
                <thead role="rowgroup">
                  <tr role="row"><th role="columnheader" scope="col">Account</th><th role="columnheader" scope="col" class="amount">Before</th><th role="columnheader" scope="col" class="amount">After</th><th role="columnheader" scope="col" class="amount">Difference</th></tr>
                </thead>
                <tbody role="rowgroup">
                  @for (row of changes(step.plan, names(), money().decimals); track row.account) {
                    <tr role="row"><th role="rowheader" scope="row">{{ row.account }}</th><td role="cell" class="amount" data-label="Before">{{ row.before }}</td><td role="cell" class="amount" data-label="After">{{ row.after }}</td><td role="cell" class="amount" data-label="Difference">{{ row.difference }}</td></tr>
                  }
                </tbody>
              </table>
              @if (balanced(step.plan); as said) {
                <p>{{ said }}</p>
              }
              @for (said of dropped(step.plan, names()); track said) {
                <app-notice wrong>{{ said }}</app-notice>
              }
              @for (side of step.plan.sides ?? []; track side.side) {
                <p>{{ sideSaid(side, money().decimals) }}</p>
              }
              @if (reconciled(step.plan, names()); as said) {
                <app-notice wrong>{{ said }}</app-notice>
              }
              @if (step.plan.final) {
                <app-notice wrong>A year these balances belong to is marked as final. Tell whoever prepared its accounts.</app-notice>
              }
              <form (submit)="save($event, reason.value, code)">
                <label>Why are they being corrected? <input #reason maxlength="200" required autocomplete="off" /></label>
                <label>Code from your authenticator app <input #code inputmode="numeric" autocomplete="one-time-code" maxlength="12" required /></label>
                @if (step.refused; as why) {
                  <app-notice wrong>{{ problem(why, zone(), 'save') }}</app-notice>
                }
                <app-no-authenticator />
                <button class="go" type="submit" [disabled]="store.busy()">Correct the opening balances</button>
              </form>
            }
            @case ('failed') {
              <app-notice wrong>{{ problem(step.error, zone(), step.step) }}</app-notice>
              <ul>
                @for (said of problems(step.error, step.codes, names()).slice(0, 20); track $index) {
                  <li>{{ said }}</li>
                }
              </ul>
              @if (step.step === 'save') {
                <p>Check the changes again before you try once more.</p>
              }
            }
          }
        </div>
        <p><a routerLink="/settings/opening">Back to Opening balances</a></p>
      }
    </app-page>
  `,
  styleUrl: './opening-typed.css',
  styles: `
    .outcome {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    form > label > input {
      box-sizing: border-box;
      width: 100%;
    }
  `,
})
export class OpeningCorrectionComponent {
  #picked = 0;
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  protected readonly store = new CorrectionStore(this.#api);
  protected readonly problem = correctionProblem;
  protected readonly problems = correctionProblems;
  protected readonly changes = changeRows;
  protected readonly sideSaid = sideWords;
  protected readonly reconciled = reconciledWords;
  protected readonly dropped = droppedWords;
  protected readonly balanced = balancingWords;
  protected readonly unchosen = signal(false);
  protected readonly banksUnread = signal(false);
  protected readonly date = linkedSignal(() => this.#found()?.date ?? '');
  protected readonly lines = linkedSignal<readonly Line[]>(() => {
    const found = this.#found();
    return found ? bookedLines(found, this.#decimals()) : [];
  });
  protected readonly theirs = signal<readonly FileRow[] | null>(null);
  protected readonly choice = signal<Choice | undefined>(undefined);
  protected readonly refused = signal('');
  readonly #edited = signal(false);
  readonly #banks = signal<readonly Partial<BankAccountView>[]>([]);
  protected readonly money = computed((): Money => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? { currency: now.session.currency, decimals: now.session.decimals } : { currency: '', decimals: 0 };
  });
  readonly #decimals = computed(() => this.money().decimals);
  protected readonly nothing = computed(() => formatFigure('0', this.#decimals()));
  protected readonly zone = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.timeZone : 'UTC';
  });
  protected readonly foreign = computed(() => new Map(this.#banks().flatMap(({ code, currency }) => (code && currency && currency !== this.money().currency ? [[code, currency] as const] : []))));
  protected readonly currencies = computed(() => offered.filter((one) => one !== this.money().currency));
  readonly #found = computed(() => {
    const now = this.store.booked();
    return now.kind === 'ready' ? now.found : undefined;
  });
  readonly #accounts = computed(() => {
    const now = this.store.booked();
    return now.kind === 'ready' ? now.accounts : [];
  });
  protected readonly names = computed(() => new Map(this.#accounts().map(({ code, name }) => [code, name])));
  protected readonly choices = computed(() => {
    const { held, earned } = typedAccounts(this.#accounts());
    return [...held, ...earned];
  });
  protected readonly amiss = computed(() => {
    const rows = this.theirs();
    return rows ? unfinished(rows, this.choice()!, this.#accounts(), this.money(), this.foreign()) : null;
  });

  readonly #bankRead = bankAccounts(this.#api).then(
    (banks) => {
      this.#banks.set(banks);
      return true;
    },
    () => {
      this.banksUnread.set(true);
      return false;
    },
  );

  constructor() {
    void this.store.load();
  }

  mayLeave(): boolean {
    return !this.#unsaved() || confirm('What you changed is not saved. Go on without it?');
  }

  protected unload(event: Event): void {
    if (this.#unsaved()) event.preventDefault();
  }

  #unsaved(): boolean {
    return this.#edited() && this.store.step().kind !== 'done';
  }

  protected named({ code, currency }: Line): string {
    return `${code} ${this.names().get(code) ?? ''}${currency ? `, in ${currency}` : ''}`;
  }

  protected dated(date: string): void {
    this.date.set(date);
    this.#changed();
  }

  protected type(at: number, box: Box, value: string): void {
    this.lines.update((lines) => lines.map((line, index) => (index === at ? { ...line, [box]: value } : line)));
    this.#changed();
  }

  protected add(code: string, currency: string): void {
    this.unchosen.set(!code);
    if (!code) return;
    const added = this.lines().length;
    this.lines.update((lines) => [...lines, { code, currency, debit: '', credit: '', home: '' }]);
    this.#changed();
    this.#focus(`[data-line="${added}"] .debit input`);
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }

  #changed(): void {
    this.#edited.set(true);
    this.store.forget();
  }

  protected async choose(chosen: HTMLInputElement): Promise<void> {
    const picked = ++this.#picked;
    this.store.forget();
    this.theirs.set(null);
    this.refused.set('');
    const file = chosen.files?.[0];
    if (!file) return;
    if (file.size > largestFile) return this.refused.set('The file is over 256 KB, the most a balances file can be.');
    const bytes = await file.arrayBuffer().catch(() => null);
    if (picked !== this.#picked) return;
    if (!bytes) return this.refused.set('The file could not be read. Choose it again.');
    const rows = fileRows(new Uint8Array(bytes));
    const wrong = unread(rows);
    if (wrong || !rows) return this.refused.set(wrong ?? '');
    if (isOurFile(rows)) return this.#replace(ourLines(rows));
    const banked = await this.#bankRead;
    if (picked !== this.#picked) return;
    if (!banked) {
      chosen.value = '';
      return;
    }
    this.choice.set(firstChoice(rows));
    this.theirs.set(rows);
  }

  protected take(): void {
    const rows = this.theirs();
    if (!rows || this.amiss()) return;
    this.#replace(balanceLines(readBalances(rows, this.choice()!, this.#accounts(), this.money(), this.foreign()).balances, this.money().decimals));
    this.theirs.set(null);
  }

  #replace(lines: readonly Line[]): void {
    this.lines.set(lines);
    this.#changed();
  }

  protected async check(event: Event): Promise<void> {
    event.preventDefault();
    await this.store.check(this.date(), this.lines());
    const { kind } = this.store.step();
    if (kind === 'planned' || kind === 'failed') this.#focus('.outcome');
  }

  protected async save(event: Event, reason: string, code: HTMLInputElement): Promise<void> {
    event.preventDefault();
    if (this.store.busy()) return;
    await this.store.save(reason, code.value);
    const step = this.store.step();
    if (step.kind === 'done') return this.#focus('.said');
    if (step.kind !== 'planned') return this.#focus('.outcome');
    code.value = '';
    afterNextRender(() => code.focus(), { injector: this.#injector });
  }
}
