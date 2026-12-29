import { Component, inject, output, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { chart, failure, saveRole, type Account } from './books-api.ts';
import { addExchangeAccounts, exchangeOffers, type Offer } from './exchange-accounts.ts';
import { addAccountFor } from './role-accounts.ts';
import { forGood, forGoodWords } from './roles-texts.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-add-exchange',
  imports: [NoticeComponent, SayDirective],
  template: `
    @if (session.may('accounts.import') && session.may('accounts.roles.update')) {
      @if (!offers().length) {
        <button type="button" [disabled]="state() === 'working' || state() === 'done'" (click)="add()">Add the accounts for other currencies</button>
      }
      @for (offer of offers(); track offer.wanted.role) {
        <p>Your chart has an account that looks meant for {{ offer.wanted.name.toLowerCase() }}.</p>
        @for (account of offer.accounts; track account.code) {
          <button #useButton type="button" [disabled]="state() === 'working'" (click)="pick(offer, account)">Use {{ account.code }} {{ account.name }}</button>
          @if (asking() === account.code) {
            <app-notice>{{ warning(account.code, offer.accounts) }}</app-notice>
            <div class="answers">
              <button type="button" (click)="useButton.focus(); use(offer, account.code)">Yes, choose it</button>
              <button type="button" (click)="useButton.focus(); asking.set(undefined)">No</button>
            </div>
          } @else if (account.used) {
            <p class="muted">{{ account.code }} already has entries.</p>
          }
        }
        @if (!asked(offer)) {
          <button type="button" class="quiet" [disabled]="state() === 'working'" (click)="addNew(offer)">Add a new one instead</button>
        }
      }
      @if (state() === 'working') {
        <p class="muted" role="status">Adding…</p>
      } @else if (state() === 'done' && !held().length) {
        <p class="muted" appSay>Added. Carry on where you were.</p>
      } @else if (state() === 'failed') {
        <app-notice wrong>The accounts could not be set up. Try again.</app-notice>
      }
      @for (account of held(); track account.code) {
        <app-notice wrong>{{ account.code }} {{ account.name }} already has entries. Choose it in Chart of accounts if it is the account to use.</app-notice>
      }
    } @else {
      <p class="muted">The owner can add these accounts in Settings, Chart of accounts.</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      justify-items: start;
      gap: 0.5rem;
      flex-basis: 100%;
    }
    p {
      margin: 0;
    }
    .answers {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
  `,
})
export class AddExchangeComponent {
  readonly added = output();
  readonly #api = inject(API);
  protected readonly session = journalSession();
  protected readonly state = signal<'idle' | 'working' | 'done' | 'failed'>('idle');
  protected readonly held = signal<readonly Account[]>([]);

  protected readonly offers = signal<readonly Offer[]>([]);
  protected readonly asking = signal<string | undefined>(undefined);
  protected readonly warning = forGoodWords;

  protected asked(offer: Offer): boolean {
    return offer.accounts.some(({ code }) => code === this.asking());
  }

  protected add(): Promise<void> {
    return this.#do(async () => {});
  }

  protected pick(offer: Offer, account: Offer['accounts'][number]): void {
    if (!forGood(offer.wanted.role, account.code, null, account.used ? [account.code] : [])) void this.use(offer, account.code);
    else this.asking.set(account.code);
  }

  protected use(offer: Offer, code: string): Promise<void> {
    return this.#do(() => saveRole(this.#api, offer.wanted.role, code));
  }

  protected addNew(offer: Offer): Promise<void> {
    return this.#do(async () => saveRole(this.#api, offer.wanted.role, await addAccountFor(this.#api, offer.wanted, await chart(this.#api))));
  }

  async #do(choose: () => Promise<unknown>): Promise<void> {
    this.state.set('working');
    this.asking.set(undefined);
    this.held.set([]);
    try {
      await choose();
      const offers = await exchangeOffers(this.#api);
      this.offers.set(offers);
      if (offers.length) return this.state.set('idle');
      this.held.set(await addExchangeAccounts(this.#api));
    } catch (error) {
      failure(error);
      await exchangeOffers(this.#api).then((offers) => this.offers.set(offers), () => {});
      this.state.set('failed');
      return;
    }
    this.state.set('done');
    if (!this.held().length) this.added.emit();
  }
}
