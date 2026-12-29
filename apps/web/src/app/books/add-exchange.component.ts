import { Component, inject, output, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { failure, type Account } from './books-api.ts';
import { addExchangeAccounts } from './exchange-accounts.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-add-exchange',
  imports: [NoticeComponent, SayDirective],
  template: `
    @if (session.may('accounts.import') && session.may('accounts.roles.update')) {
      <button type="button" [disabled]="state() === 'working' || state() === 'done'" (click)="add()">Add the accounts for other currencies</button>
      @if (state() === 'working') {
        <p class="muted" role="status">Adding…</p>
      } @else if (state() === 'done' && !held().length) {
        <p class="muted" appSay>Added. Carry on where you were.</p>
      } @else if (state() === 'failed') {
        <app-notice wrong>The accounts could not be added. Try again.</app-notice>
      }
      @for (account of held(); track account.code) {
        <app-notice wrong>{{ account.code }} {{ account.name }} already has entries. Choose it in Chart of accounts if it is the account to use.</app-notice>
      }
    } @else {
      <p class="muted">The owner can add these accounts in Settings, Chart of accounts.</p>
    }
  `,
})
export class AddExchangeComponent {
  readonly added = output();
  readonly #api = inject(API);
  protected readonly session = journalSession();
  protected readonly state = signal<'idle' | 'working' | 'done' | 'failed'>('idle');
  protected readonly held = signal<readonly Account[]>([]);

  protected async add(): Promise<void> {
    this.state.set('working');
    this.held.set([]);
    let held: Account[];
    try {
      held = await addExchangeAccounts(this.#api);
    } catch (error) {
      failure(error);
      this.state.set('failed');
      return;
    }
    this.held.set(held);
    this.state.set('done');
    if (!held.length) this.added.emit();
  }
}
