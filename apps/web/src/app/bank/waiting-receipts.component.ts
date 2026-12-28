import { Component, inject, input, output } from '@angular/core';
import type { WaitingReceipt } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { WaitingReceiptsStore } from './waiting-receipts-state.ts';

@Component({
  selector: 'app-waiting-receipts',
  imports: [NoticeComponent],
  template: `
    @let now = store.state();
    <button type="button" class="quiet" data-files="receipts" [attr.aria-expanded]="now.kind !== 'closed'" (click)="store.toggle()">Use a waiting receipt</button>
    @if (now.kind === 'loading') {
      <p class="muted" role="status">Loading receipts…</p>
    } @else if (now.kind === 'failed') {
      <app-notice wrong>{{ now.problem }}</app-notice>
      <p><button type="button" (click)="store.load()">Try again</button></p>
    } @else if (now.kind === 'ready') {
      @if (now.problem) {
        <app-notice wrong>{{ now.problem }}</app-notice>
      }
      @if (now.receipts.length) {
        <ul aria-label="Waiting receipts">
          @for (each of now.receipts; track each.draft) {
            <li>
              <button type="button" [disabled]="!!now.using" (click)="use(each)">
                <span>{{ each.name }}</span>
                <span class="muted">added {{ day(each) }}</span>
              </button>
            </li>
          }
        </ul>
        @if (now.more) {
          <p class="muted">Only the newest are listed.</p>
        }
      } @else {
        <p class="muted">No receipts are waiting. A draft somebody has written on is not listed.</p>
      }
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    ul,
    p,
    app-notice {
      flex-basis: 100%;
      margin: 0;
    }
    ul {
      margin-top: var(--s2);
      padding: 0;
      list-style: none;
      max-height: 16rem;
      overflow-y: auto;
    }
    li + li {
      margin-top: var(--s2);
    }
    li button {
      display: flex;
      flex-wrap: wrap;
      width: 100%;
      max-width: 32rem;
      align-items: center;
      gap: var(--s3);
      text-align: left;
      overflow-wrap: anywhere;
    }
  `,
})
export class WaitingReceiptsComponent {
  readonly line = input.required<string>();
  readonly used = output<WaitingReceipt>();
  readonly #session = inject(SESSION);
  protected readonly store = new WaitingReceiptsStore(inject(API), () => this.line());

  protected day({ addedAt }: WaitingReceipt): string {
    const now = this.#session.state();
    const zone = now.kind === 'signed-in' ? now.session.timeZone : 'UTC';
    return formatDay(today(zone, new Date(addedAt)), Number(today(zone).slice(0, 4)));
  }

  protected async use(receipt: WaitingReceipt): Promise<void> {
    if (await this.store.use(receipt)) this.used.emit(receipt);
  }
}
