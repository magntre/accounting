import { afterNextRender, Component, ElementRef, inject, Injector, signal } from '@angular/core';
import { formatAmount, formatDay } from '../format.ts';
import { NoticeComponent } from '../notice.component.ts';
import { API } from '../services.ts';
import { LinesStore } from './lines-state.ts';
import { rowInHand } from './row-in-hand.ts';

@Component({
  selector: 'app-bank-lines',
  imports: [NoticeComponent],
  template: `
    @let now = store.state();
    <div class="head">
      <h1 tabindex="-1">Lines to code</h1>
      @if (now.kind === 'ready' && now.accounts.length > 1) {
        <label>
          Bank account
          <select #account (change)="choose(account.value)">
            @for (each of now.accounts; track each.id) {
              <option [value]="each.id" [selected]="each.id === now.account?.id">{{ each.label }}</option>
            }
          </select>
        </label>
      }
    </div>
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading lines…</p>
      }
      @case ('failed') {
        <app-notice wrong>
          The lines could not be loaded. Nothing was changed.
          @if (now.error.requestId) {
            Reference: {{ now.error.requestId }}
          }
        </app-notice>
        <p><button type="button" (click)="store.load()">Try again</button></p>
      }
      @case ('ready') {
        @if (!now.account) {
          <p>There is no bank account yet. An administrator adds one with the <code>accounting bank add</code> command.</p>
        } @else if (!now.lines.length) {
          <p>No lines in {{ now.account.label }} yet. An administrator imports a statement with the <code>accounting bank import</code> command.</p>
        } @else {
          <table class="rows">
            <caption class="muted">{{ now.account.label }}, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Details</th>
                <th scope="col" class="amount">Amount</th>
              </tr>
            </thead>
            <tbody (keydown)="move($event)" (focusin)="hold($event)">
              @for (line of now.lines; track line.id; let index = $index) {
                <tr [tabindex]="index === held() ? 0 : -1">
                  <td class="day">{{ day(line.date) }}</td>
                  <td class="details">
                    {{ line.description }}
                    @if (line.excluded !== null) {
                      <span class="muted">Left out: {{ line.excluded }}</span>
                    }
                  </td>
                  <td class="amount" [class.muted]="line.excluded !== null">{{ amount(line.amount.amount, now.account.decimals) }}</td>
                </tr>
              }
            </tbody>
          </table>
          @if (now.older !== 'idle' && now.older !== 'loading') {
            <app-notice wrong>
              Older lines could not be loaded. Try again.
              @if (now.older.requestId) {
                Reference: {{ now.older.requestId }}
              }
            </app-notice>
          }
          @if (now.next !== null) {
            <p><button type="button" [disabled]="now.older === 'loading'" (click)="older(now.lines.length)">Show older lines</button></p>
          }
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    .head {
      display: flex;
      flex-wrap: wrap;
      align-items: start;
      justify-content: space-between;
      gap: var(--s3);
    }
    h1 {
      margin: 0;
    }
    .details span {
      display: block;
      font-weight: 400;
    }
  `,
})
export class BankLinesComponent {
  protected readonly store = new LinesStore(inject(API));
  protected readonly held = signal(0);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #year = new Date().getFullYear();
  protected readonly amount = formatAmount;

  constructor() {
    void this.store.load();
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }

  protected choose(id: string): void {
    this.held.set(0);
    void this.store.choose(id).then(() => this.#focus('select'));
  }

  protected async older(shown: number): Promise<void> {
    await this.store.older();
    const now = this.store.state();
    if (now.kind === 'ready' && now.lines.length > shown) this.held.set(shown);
    if (now.kind === 'ready' && now.lines.length > shown) this.#focus('tbody tr[tabindex="0"]');
  }

  protected hold(event: FocusEvent): void {
    const row = (event.target as HTMLElement).closest('tr');
    if (row) this.held.set(row.sectionRowIndex);
  }

  protected move(event: KeyboardEvent): void {
    const rows = (event.currentTarget as HTMLTableSectionElement).rows;
    const next = rowInHand(event.key, this.held(), rows.length);
    if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    rows[next]?.focus();
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
