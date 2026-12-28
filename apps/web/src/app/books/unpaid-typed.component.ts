import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output, type OnInit } from '@angular/core';
import type { OpeningItemRemoved } from '../../../../../libs/api/src/routes.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { BillLinesComponent } from '../documents/bill-lines.component.ts';
import { currenciesFor, typedTotal } from '../documents/bill-draft.ts';
import { API, SESSION } from '../services.ts';
import { UnpaidTypedStore } from './unpaid-typed-state.ts';
import { decimalsOf, lineNumbers, typedAgain, typedChoices } from './unpaid-typed.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-unpaid-typed',
  imports: [FinalYearComponent, BillLinesComponent, NoticeComponent],
  host: { '(window:beforeunload)': 'unload($event)' },
  template: `
    @let item = store.item();
    @let offered = store.offered();
    <h2 tabindex="-1">Type one by hand</h2>
    @if (offered.kind === 'loading') {
      <p class="muted" role="status">Loading…</p>
    } @else if (offered.kind === 'failed') {
      <app-notice wrong>Your accounts could not be read.</app-notice>
      <button type="button" (click)="store.load()">Try again</button>
      <button type="button" class="quiet" (click)="close()">Back to the file</button>
    } @else if (choices(); as codes) {
      <form aria-label="Type one" novalidate (submit)="$event.preventDefault(); check()">
        <fieldset class="bare" [disabled]="busy()">
          <div class="fields">
            <label>
              What it is
              <select #kind (change)="pick(kind.value)">
                <option value="invoice" [selected]="item.kind === 'invoice'">Invoice you sent</option>
                <option value="bill" [selected]="item.kind === 'bill'">Bill you received</option>
              </select>
            </label>
            <label>Its number <input #number name="number" maxlength="50" autocomplete="off" [value]="item.number" (input)="change({ number: number.value })" /></label>
            <label>
              Currency
              <select #currency name="currency" (change)="change({ currency: currency.value })">
                @for (each of currencies(); track each) {
                  <option [value]="each" [selected]="each === item.currency">{{ each }}</option>
                }
              </select>
            </label>
            <label class="wide">{{ item.kind === 'invoice' ? 'Customer' : 'Supplier' }} <input #party name="party" maxlength="200" autocomplete="off" [value]="item.party" (input)="change({ party: party.value })" /></label>
            <label>Its date <input #date name="date" type="date" [value]="item.date" (change)="dated(date.value)" /></label>
            <label>Due date, if any <input #due name="dueDate" type="date" [value]="item.dueDate" (change)="change({ dueDate: due.value })" /></label>
          </div>
          <app-final-year [date]="item.date" />
          <app-bill-lines [lines]="item.lines" [choices]="codes" [saved]="saved()" (changed)="line($event.key, $event.change)" (added)="add()" (removed)="remove($event)" />
          <p class="total">Total {{ item.currency }} <strong>{{ total() }}</strong></p>
        </fieldset>
        <p class="muted">Checking changes nothing.</p>
        <div class="bar">
          <button type="submit" [disabled]="busy()">Check it</button>
          <button type="button" class="quiet" [disabled]="busy()" (click)="close()">Back to the file</button>
        </div>
      </form>
    }
  `,
  styleUrl: '../documents/bill-form.css',
  styles: `
    :host {
      display: grid;
      gap: var(--s3);
    }
    h2 {
      margin: 0;
    }
    .bar {
      display: flex;
      gap: var(--s3);
    }
  `,
})
export class UnpaidTypedComponent implements OnInit {
  readonly home = input.required<string>();
  readonly decimals = input.required<number>();
  readonly busy = input(false);
  readonly edited = output();
  readonly checking = output<Blob>();
  readonly closed = output();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new UnpaidTypedStore(this.#api, this.#home());

  protected readonly choices = computed(() => {
    const offered = this.store.offered();
    return offered.kind === 'ready' ? typedChoices(this.store.item().kind, offered.choices) : undefined;
  });
  protected readonly currencies = computed(() => currenciesFor(this.home()));
  protected readonly saved = computed(() => {
    const { kind, currency } = this.store.item();
    return { kind, abroad: currency === this.home() ? null : this.home() };
  });
  protected readonly total = computed(() => {
    const { lines, currency } = this.store.item();
    return typedTotal(lines, decimalsOf(currency, { home: this.home(), decimals: this.decimals() }));
  });

  ngOnInit(): void {
    void this.store.load();
    this.#focus('h2');
  }

  date(): string {
    return this.store.item().date;
  }

  lineNumbers(): readonly number[] {
    return lineNumbers(this.store.item());
  }

  clear(): void {
    this.store.clear();
  }

  fill(removed: OpeningItemRemoved): void {
    void this.store.fill(typedAgain(removed, { home: this.home(), decimals: this.decimals() }));
    this.#focus('h2');
  }

  mayLeave(): boolean {
    return !this.store.changed() || confirm('What you typed is not saved. Go on without it?');
  }

  protected unload(event: Event): void {
    if (this.store.changed()) event.preventDefault();
  }

  protected close(): void {
    if (this.mayLeave()) this.closed.emit();
  }

  protected pick(kind: string): void {
    this.store.kind(kind === 'bill' ? 'bill' : 'invoice');
    this.edited.emit();
  }

  protected change(change: Parameters<UnpaidTypedStore['change']>[0]): void {
    this.store.change(change);
    this.edited.emit();
  }

  protected dated(date: string): void {
    void this.store.date(date);
    this.edited.emit();
  }

  protected line(key: number, change: Parameters<UnpaidTypedStore['line']>[1]): void {
    this.store.line(key, change);
    this.edited.emit();
  }

  protected add(): void {
    this.#focus(`[data-line="${this.store.addLine()}"]`);
    this.edited.emit();
  }

  protected remove(key: number): void {
    this.store.removeLine(key);
    this.#focus('[data-add]');
    this.edited.emit();
  }

  protected async check(): Promise<void> {
    const file = await this.store.file(this.decimals());
    if (file) this.checking.emit(file);
  }

  #home(): string {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.currency : '';
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
