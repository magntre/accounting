import { Component, inject, output, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { failure, type Account } from './books-api.ts';
import { addTransfersAccount, transfersAccountName } from './transfers-account.ts';

@Component({
  selector: 'app-add-transfers',
  imports: [NoticeComponent],
  template: `
    @if (session.may('accounts.import') && session.may('accounts.roles.update')) {
      <button type="button" [disabled]="state() === 'working'" (click)="add()">Add the account “{{ name }}”</button>
      @if (state() === 'working') {
        <p class="muted" role="status">Adding…</p>
      } @else if (state() === 'failed') {
        <app-notice wrong>The account could not be added. Try again.</app-notice>
      }
      @if (held(); as account) {
        <app-notice wrong>{{ account.code }} {{ account.name }} already has entries. Choose it in Chart of accounts if it is the account to use.</app-notice>
      }
    }
  `,
})
export class AddTransfersComponent {
  readonly added = output();
  readonly #api = inject(API);
  protected readonly session = journalSession();
  protected readonly name = transfersAccountName;
  protected readonly state = signal<'idle' | 'working' | 'failed'>('idle');

  protected readonly held = signal<Account | undefined>(undefined);

  protected async add(): Promise<void> {
    this.state.set('working');
    this.held.set(undefined);
    let held: Account | undefined;
    try {
      held = await addTransfersAccount(this.#api);
    } catch (error) {
      failure(error);
      this.state.set('failed');
      return;
    }
    this.state.set('idle');
    this.held.set(held);
    if (!held) this.added.emit();
  }
}
