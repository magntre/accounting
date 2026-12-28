import { Component, computed, inject, input, output, signal } from '@angular/core';
import type { BankAccountView } from '../../../../../libs/api/src/routes.ts';
import { bankAccounts } from '../bank/bank-api.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import type { Account } from './books-api.ts';
import { typedAccounts, typedFile, type Box, type Typed } from './opening-typed.ts';

@Component({
  selector: 'app-opening-row',
  template: `
    <fieldset [disabled]="busy()">
      <legend>{{ account().code }} {{ account().name }}{{ currency() ? ', in ' + currency() : '' }}</legend>
      <label>Debit <input #debit inputmode="decimal" autocomplete="off" (input)="typed.emit({ box: 'debit', value: debit.value })" /></label>
      <label>Credit <input #credit inputmode="decimal" autocomplete="off" (input)="typed.emit({ box: 'credit', value: credit.value })" /></label>
      @if (currency()) {
        <label>Worth in {{ home() }} <input #worth inputmode="decimal" autocomplete="off" (input)="typed.emit({ box: 'home', value: worth.value })" /></label>
      }
    </fieldset>
  `,
  styles: `
    fieldset {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
      margin: 0;
      padding: var(--s3) 0;
      border: 0;
      border-bottom: 1px solid var(--line);
    }
    input {
      width: 10rem;
    }
  `,
})
export class OpeningRowComponent {
  readonly account = input.required<Account>();
  readonly currency = input<string>();
  readonly home = input('');
  readonly busy = input(false);
  readonly typed = output<{ box: Box; value: string }>();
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
        @for (account of groups().held; track account.code) {
          <app-opening-row [account]="account" [currency]="foreign().get(account.code)" [home]="home()" [busy]="busy()" (typed)="type(account.code, $event)" />
        }
        <details>
          <summary>Income and expenses</summary>
          @for (account of groups().earned; track account.code) {
            <app-opening-row [account]="account" [currency]="foreign().get(account.code)" [home]="home()" [busy]="busy()" (typed)="type(account.code, $event)" />
          }
        </details>
        <button type="submit" [disabled]="busy()">Check balances</button>
      </form>
    </details>
  `,
  imports: [NoticeComponent, OpeningRowComponent],
  styles: `
    summary {
      min-height: var(--control);
      cursor: pointer;
      color: var(--act);
    }
    form {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    button {
      align-self: start;
    }
  `,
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
  #typed: Typed = new Map();

  constructor() {
    void bankAccounts(inject(API)).then(
      (banks) => this.#banks.set(banks),
      () => this.unread.set(true),
    );
  }

  protected type(code: string, { box, value }: { box: Box; value: string }): void {
    this.#typed = new Map(this.#typed).set(code, { ...this.#typed.get(code), [box]: value });
    this.changed.emit();
  }

  protected send(event: Event): void {
    event.preventDefault();
    const { codes, text } = typedFile(this.accounts(), this.#typed, this.foreign());
    this.checked.emit({ file: new Blob([text], { type: 'text/csv' }), codes });
  }
}
