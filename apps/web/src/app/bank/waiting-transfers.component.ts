import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { waitingTransfers, type WaitingTransfer } from './coding-api.ts';
import { movingText, todoText } from './waiting-transfers-texts.ts';
import { failure } from '../books/books-api.ts';

@Component({
  selector: 'app-waiting-transfers',
  imports: [NoticeComponent],
  template: `
    @let found = transfers();
    @if (found === 'failed') {
      <app-notice wrong>The money on the way could not be loaded.</app-notice>
    } @else if (found.length) {
      <details>
        <summary>Money on the way between your accounts ({{ found.length }})</summary>
        <p class="muted">One side of each is coded, for more than five days.</p>
        <ul>
          @for (each of found; track each.line) {
            <li>
              <strong>{{ moving(each) }}</strong>
              <span>{{ todo(each) }}</span>
            </li>
          }
        </ul>
      </details>
    }
  `,
  styles: `
    summary {
      min-height: var(--control);
      cursor: pointer;
      color: var(--act);
    }
    ul {
      max-width: 44rem;
      margin: var(--s3) 0 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      flex-direction: column;
      gap: var(--s1);
      padding: var(--s3) 0;
      border-bottom: 1px solid var(--line);
      overflow-wrap: anywhere;
    }
  `,
})
export class WaitingTransfersComponent {
  readonly changed = input(0);
  readonly #api = inject(API);
  readonly #session = journalSession();
  protected readonly transfers = signal<readonly WaitingTransfer[] | 'failed'>([]);
  #turn = 0;

  constructor() {
    effect(() => {
      this.changed();
      if (this.#session.may('bank.coding.read')) untracked(() => void this.#load());
    });
  }

  protected moving(each: WaitingTransfer): string {
    return movingText(each, this.#session.decimals(), this.#year());
  }

  protected todo(each: WaitingTransfer): string {
    return todoText(each, this.#year());
  }

  #year(): number {
    return Number(this.#session.today().slice(0, 4));
  }

  async #load(): Promise<void> {
    const turn = ++this.#turn;
    try {
      const found = await waitingTransfers(this.#api);
      if (turn === this.#turn) this.transfers.set(found);
    } catch (error) {
      failure(error);
      if (turn === this.#turn) this.transfers.set('failed');
    }
  }
}
