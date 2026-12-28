import { Component, computed, inject, input, output, signal } from '@angular/core';
import type { BankAccountView } from '../../../../../libs/api/src/routes.ts';
import { bankAccounts } from '../bank/bank-api.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import type { Account } from './books-api.ts';
import { anyTyped, typedAccounts, typedFile, typedTotals, type Box, type Typed } from './opening-typed.ts';

let rows = 0;

@Component({
  selector: 'app-opening-row',
  template: `
    <div class="line" role="group" [attr.aria-labelledby]="named">
      <span class="name" [id]="named">{{ account().code }} {{ account().name }}{{ currency() ? ', in ' + currency() : '' }}</span>
      <label class="debit"><span class="word">Debit</span> <input #debit inputmode="decimal" autocomplete="off" [disabled]="busy()" (input)="typed.emit({ box: 'debit', value: debit.value })" /></label>
      <label class="credit"><span class="word">Credit</span> <input #credit inputmode="decimal" autocomplete="off" [disabled]="busy()" (input)="typed.emit({ box: 'credit', value: credit.value })" /></label>
      @if (currency()) {
        <label class="worth"><span class="word">Worth in {{ home() }}</span> <input #worth inputmode="decimal" autocomplete="off" [disabled]="busy()" (input)="typed.emit({ box: 'home', value: worth.value })" /></label>
      }
    </div>
  `,
  styleUrl: './opening-typed.css',
})
export class OpeningRowComponent {
  readonly account = input.required<Account>();
  readonly currency = input<string>();
  readonly home = input('');
  readonly busy = input(false);
  readonly typed = output<{ box: Box; value: string }>();
  protected readonly named = `opening-account-${(rows += 1)}`;
}

@Component({
  selector: 'app-opening-typed',
  template: `
    <details [hidden]="!groups().held.length && !groups().earned.length">
      <summary>Type the balances here instead</summary>
      <form (submit)="send($event)">
        <p class="muted">
          Fill in only the accounts that have a balance, each on one side. Money in the bank is a debit and a loan is a credit.
          Amounts are in {{ home() }} unless the account names another currency. Checking changes nothing.
        </p>
        @if (unread()) {
          <app-notice wrong>The bank accounts could not be read, so a US dollar or euro account has no box for its home value. Reload the page.</app-notice>
        }
        <div class="line heads" aria-hidden="true">
          <span class="debit">Debit</span>
          <span class="credit">Credit</span>
          @if (foreign().size) {
            <span class="worth">Worth in {{ home() }}</span>
          }
        </div>
        @for (account of groups().held; track account.code) {
          <app-opening-row [account]="account" [currency]="foreign().get(account.code)" [home]="home()" [busy]="busy()" (typed)="type(account.code, $event)" />
        }
        <details>
          <summary>Income and expenses</summary>
          @for (account of groups().earned; track account.code) {
            <app-opening-row [account]="account" [currency]="foreign().get(account.code)" [home]="home()" [busy]="busy()" (typed)="type(account.code, $event)" />
          }
        </details>
        @if (totals()) {
          <p role="status">{{ totals() }}</p>
        }
        <button type="submit" [disabled]="busy()">Check balances</button>
      </form>
    </details>
  `,
  imports: [NoticeComponent, OpeningRowComponent],
  styleUrl: './opening-typed.css',
})
export class OpeningTypedComponent {
  readonly accounts = input.required<readonly Account[]>();
  readonly busy = input(false);
  readonly changed = output();
  readonly checked = output<{ file: Blob; codes: readonly string[] }>();
  readonly #session = inject(SESSION);
  protected readonly home = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.currency : '';
  });
  protected readonly groups = computed(() => typedAccounts(this.accounts()));
  readonly #banks = signal<readonly Partial<BankAccountView>[]>([]);
  protected readonly foreign = computed(() => new Map(this.#banks().flatMap(({ code, currency }) => (code && currency && currency !== this.home() ? [[code, currency] as const] : []))));
  protected readonly unread = signal(false);
  readonly #typed = signal<Typed>(new Map());
  readonly #decimals = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.decimals : 0;
  });
  protected readonly totals = computed(() => (anyTyped(this.#typed()) ? typedTotals(this.accounts(), this.#typed(), this.foreign(), this.#decimals()) : ''));

  constructor() {
    void bankAccounts(inject(API)).then(
      (banks) => this.#banks.set(banks),
      () => this.unread.set(true),
    );
  }

  protected type(code: string, { box, value }: { box: Box; value: string }): void {
    this.#typed.update((typed) => new Map(typed).set(code, { ...typed.get(code), [box]: value }));
    this.changed.emit();
  }

  unsaved(): boolean {
    return anyTyped(this.#typed());
  }

  protected send(event: Event): void {
    event.preventDefault();
    const { codes, text } = typedFile(this.accounts(), this.#typed(), this.foreign());
    this.checked.emit({ file: new Blob([text], { type: 'text/csv' }), codes });
  }
}
