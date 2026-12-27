import { afterNextRender, Component, ElementRef, inject, Injector, input, output, type OnInit } from '@angular/core';
import { formatAmount, formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import type { BankLine } from './bank-api.ts';
import { HeldStore } from './held-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-held',
  imports: [NoticeComponent, ChartLinkComponent],
  template: `
    @let now = store.state();
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Looking for the line it may repeat…</p>
      }
      @case ('failed') {
        <app-notice wrong>{{ now.problems.join(' ') }} <app-chart-link [said]="now.problems" /></app-notice>
        <p class="actions">
          <button type="button" (click)="load()">Try again</button>
          <button type="button" class="quiet close" (click)="closed.emit()">Close</button>
        </p>
      }
      @case ('held') {
        @if (now.candidates.length) {
          <p>This may be a line you already have. Is it one of these?</p>
          <ul>
            @for (each of now.candidates; track each.id) {
              <li>
                <span>{{ day(each.date) }}</span>
                <span class="text">
                  {{ each.description }}
                  @if (each.coding) {
                    <span class="muted">Coded</span>
                  }
                </span>
                <span class="amount">{{ amount(each.amount.amount, decimals()) }}</span>
                <button type="button" [disabled]="now.busy" (click)="decide(each.id)">Same as this</button>
              </li>
            }
          </ul>
        } @else {
          <p>No line it could repeat is still there.</p>
        }
        <p class="muted">The same line is kept once. A different line is counted, and can then be coded.</p>
        @if (now.problems.length) {
          <app-notice wrong>{{ now.problems.join(' ') }} <app-chart-link [said]="now.problems" /></app-notice>
        }
        <p class="actions">
          <button type="button" [disabled]="now.busy" (click)="decide(null)">It is a different line</button>
          <button type="button" class="quiet close" (click)="closed.emit()">Close</button>
        </p>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      padding-block: var(--s3);
      font-weight: 400;
    }
    p,
    ul {
      margin: 0;
    }
    ul {
      padding: 0;
      list-style: none;
    }
    li,
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
    }
    li {
      padding-block: var(--s2);
    }
    .text {
      flex: 1 1 12rem;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .text span {
      display: block;
    }
  `,
})
export class HeldComponent implements OnInit {
  readonly line = input.required<BankLine>();
  readonly decimals = input.required<number>();
  readonly decided = input.required<(id: string, same: boolean) => void>();
  readonly gone = input.required<(id: string, why: string) => void>();
  readonly closed = output<void>();
  protected store!: HeldStore;
  readonly #api = inject(API);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #year = new Date().getFullYear();
  protected readonly amount = formatAmount;

  ngOnInit(): void {
    this.store = new HeldStore(this.#api, this.line().id, this.line().amount.currency);
    this.load();
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }

  protected load(): void {
    this.#then(this.store.load());
  }

  protected decide(same: string | null): void {
    this.#then(this.store.decide(same), same !== null);
  }

  #then(done: Promise<void>, same = false): void {
    const decided = this.decided();
    const gone = this.gone();
    const { id } = this.line();
    void done.then(() => {
      const now = this.store.state();
      if (now.kind === 'decided') return decided(id, same);
      if (now.kind === 'moved') return gone(id, now.why);
      afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('button.close')?.focus(), { injector: this.#injector });
    });
  }
}
