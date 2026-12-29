import { Component, computed, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { pagedList } from '../paged-list.ts';
import { today } from '../reports/report-texts.ts';
import { SESSION } from '../services.ts';
import type { OpeningItemList, OpeningItemRemoved } from './books-api.ts';
import type { UnpaidListStore } from './unpaid-list-state.ts';
import { UnpaidSidesComponent } from './unpaid-sides.component.ts';
import { itemName, keptWords, removalProblem, savedVisible } from './unpaid-texts.ts';

type Item = OpeningItemList['items'][number];

@Component({
  selector: 'app-unpaid-list',
  imports: [NoticeComponent, RouterLink, UnpaidSidesComponent],
  host: { '(window:beforeprint)': 'list.print(true)', '(window:afterprint)': 'list.print(false)' },
  template: `
    @let state = store().state();
    <h2 tabindex="-1">Saved already</h2>
    @if (removed()) {
      <app-notice>Removed {{ removed() }}. Nothing was posted to the ledger.</app-notice>
      @if (values(); as values) {
        <button type="button" class="quiet" (click)="again.emit(values)">Enter it again</button>
      }
    }
    @if (store().stopped(); as error) {
      <app-notice wrong>{{ removalProblem(error) }}</app-notice>
    }
    @switch (state.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading…</p>
      }
      @case ('failed') {
        <app-notice wrong>The saved invoices and bills could not be read. <button type="button" class="quiet" (click)="store().load()">Try again</button></app-notice>
      }
      @case ('ready') {
        @if (!state.list.items.length) {
          <p class="muted">Nothing is saved yet.</p>
        } @else {
          @if (state.list.compared; as compared) {
            <app-unpaid-sides [sides]="compared.sides" [decimals]="decimals()" caption="What is saved, beside the opening balances" heading="Saved" [savable]="false" />
            @if (compared.gstDiffers) {
              <p>The GST on these differs from what the opening balances hold for unpaid GST.</p>
            }
            @if (compared.gstToMove) {
              <p><a routerLink="/settings/opening">GST on unpaid invoices and bills, on Opening balances</a></p>
            }
          }
          @let saved = visible();
          <table class="rows">
            <caption class="muted">Invoices and bills not paid at the start</caption>
            <thead>
              <tr>
                <th scope="col">Invoice or bill</th>
                <th scope="col">Date</th>
                <th scope="col" class="money">Amount</th>
                <th scope="col"><span class="hidden">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              @for (item of saved.items; track item.id) {
                <tr tabindex="-1" [attr.data-item]="item.id">
                  <th scope="row">{{ itemName(item) }}</th>
                  <td class="day">{{ day(item.date) }}</td>
                  <td class="money">{{ amount(item) }}</td>
                  <td>
                    @if (item.kept) {
                      <span class="muted">{{ keptWords[item.kept] }}</span>
                    } @else if (asking() === item.id) {
                      <p>Remove {{ itemName(item) }}? You can enter it again afterwards.</p>
                      <button type="button" [disabled]="store().removing()" (click)="remove(item)">Remove it</button>
                      <button type="button" class="quiet" data-keep [disabled]="store().removing()" (click)="ask(item, false)">Keep it</button>
                    } @else {
                      <button type="button" class="quiet" data-ask [attr.aria-label]="'Remove ' + itemName(item)" (click)="ask(item, true)">Remove</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
          @if (saved.more) {
            <p class="no-print"><button type="button" (click)="list.more()">Show more</button> <span class="muted">{{ saved.more }}</span></p>
          }
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    .money {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    th[scope='row'] {
      color: var(--ink);
      font-size: var(--body);
      text-align: left;
      font-weight: 400;
    }
    .day,
    td.money {
      white-space: nowrap;
    }
    p {
      margin: 0 0 var(--s2);
    }
    td button,
    .no-print button {
      margin-right: var(--s3);
    }
    .hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  `,
})
export class UnpaidListComponent {
  readonly store = input.required<UnpaidListStore>();
  readonly changed = output();
  readonly again = output<OpeningItemRemoved>();
  protected readonly itemName = itemName;
  protected readonly keptWords = keptWords;
  protected readonly removalProblem = removalProblem;
  protected readonly asking = signal('');
  protected readonly removed = signal('');
  protected readonly values = signal<OpeningItemRemoved | undefined>(undefined);
  protected readonly list = pagedList();
  protected readonly visible = computed(() => {
    const state = this.store().state();
    const list = state.kind === 'ready' ? state.list : undefined;
    return savedVisible(list?.items ?? [], !!list?.compared, this.list.shown(), this.list.printing());
  });
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #now = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? { decimals: now.session.decimals, year: Number(today(now.session.timeZone).slice(0, 4)) } : { decimals: 0, year: 0 };
  });
  protected readonly decimals = computed(() => this.#now().decimals);

  show(id: string): void {
    const state = this.store().state();
    if (state.kind === 'ready') this.list.reach(state.list.items.findIndex((item) => item.id === id));
    focusAfterRender(this.#host.nativeElement, `[data-item="${CSS.escape(id)}"]`, this.#injector);
  }

  protected day(date: string): string {
    return formatDay(date, this.#now().year);
  }

  protected amount({ gross }: Item): string {
    const home = this.#session.state();
    const foreign = home.kind === 'signed-in' && gross.currency !== home.session.currency;
    return foreign ? `${gross.currency} ${formatFigure(gross.amount, 2)}` : formatFigure(gross.amount, this.decimals());
  }

  protected ask(item: Item, asking: boolean): void {
    this.asking.set(asking ? item.id : '');
    this.removed.set('');
    this.values.set(undefined);
    this.store().forget();
    focusAfterRender(this.#host.nativeElement, `[data-item="${CSS.escape(item.id)}"] ${asking ? '[data-keep]' : '[data-ask]'}`, this.#injector);
  }

  protected async remove(item: Item): Promise<void> {
    const done = await this.store().remove(item.id);
    this.asking.set('');
    if (done) {
      this.values.set(done.values);
      this.removed.set(itemName(item));
      this.changed.emit();
    }
    focusAfterRender(this.#host.nativeElement, 'h2', this.#injector);
  }
}
