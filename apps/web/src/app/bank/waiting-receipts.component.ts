import { Component, computed, inject, input, output } from '@angular/core';
import type { WaitingReceipt } from '../../../../../libs/api/src/routes.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { FileViewComponent } from '../documents/file-view.component.ts';
import { contentPath } from '../files/files-api.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { nearFirst, WaitingReceiptsStore } from './waiting-receipts-state.ts';

@Component({
  selector: 'app-waiting-receipts',
  imports: [FileViewComponent, NoticeComponent],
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
        <ul aria-label="Waiting receipts" (keydown.arrowdown)="move($event, 1)" (keydown.arrowup)="move($event, -1)">
          @for (each of ordered(); track each.draft) {
            <li>
              <button type="button" [attr.aria-pressed]="now.shown === each.draft" [disabled]="!!now.using" (click)="store.show(each)" (keydown.enter)="enter($event, each)">
                <span>{{ each.name }}</span>
                <span class="muted">added {{ day(each) }}</span>
              </button>
            </li>
          }
        </ul>
        @if (now.more) {
          <p class="muted">Only the newest are listed.</p>
        }
        @if (shown(); as receipt) {
          <section aria-label="Receipt shown">
            <p><button type="button" class="go" [disabled]="!!now.using" (click)="use(receipt)">Use this one</button></p>
            @for (each of [receipt]; track each.draft) {
              <app-file-view [file]="{ id: each.file, name: each.name, type: each.type }" />
            }
            <p><a [href]="path(receipt.file)" [attr.download]="receipt.name">{{ receipt.name }}</a></p>
          </section>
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
    section,
    p,
    app-notice {
      flex-basis: 100%;
      margin: 0;
    }
    ul {
      margin: var(--s2) calc(-1 * var(--s1)) 0;
      padding: var(--s1);
      scroll-padding: var(--s1);
      list-style: none;
      max-height: 16rem;
      overflow-y: auto;
    }
    section {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      margin-top: var(--s3);
    }
    li button[aria-pressed='true'] {
      border-color: var(--ink);
      font-weight: 600;
    }
    a {
      overflow-wrap: anywhere;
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
      gap: 0 var(--s3);
      padding-block: var(--s2);
      text-align: left;
      overflow-wrap: anywhere;
    }
  `,
})
export class WaitingReceiptsComponent {
  readonly line = input.required<string>();
  readonly date = input.required<string>();
  readonly used = output<WaitingReceipt>();
  readonly #session = inject(SESSION);
  protected readonly store = new WaitingReceiptsStore(inject(API), () => this.line());

  protected readonly path = contentPath;
  readonly #zone = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.timeZone : 'UTC';
  });
  protected readonly ordered = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? nearFirst(now.receipts, this.date(), ({ addedAt }) => today(this.#zone(), new Date(addedAt))) : [];
  });
  readonly shown = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? now.receipts.find(({ draft }) => draft === now.shown) : undefined;
  });

  protected day({ addedAt }: WaitingReceipt): string {
    return formatDay(today(this.#zone(), new Date(addedAt)), Number(today(this.#zone()).slice(0, 4)));
  }

  protected enter(event: Event, receipt: WaitingReceipt): void {
    const { repeat } = event as KeyboardEvent;
    if (!repeat && this.shown()?.draft !== receipt.draft) return;
    event.preventDefault();
    if (!repeat) void this.use(receipt);
  }

  protected move(event: Event, by: number): void {
    event.preventDefault();
    const rows = [...(event.currentTarget as HTMLElement).querySelectorAll('button')];
    rows[rows.indexOf(event.target as HTMLButtonElement) + by]?.focus();
  }

  protected async use(receipt: WaitingReceipt): Promise<void> {
    if (await this.store.use(receipt)) this.used.emit(receipt);
  }
}
