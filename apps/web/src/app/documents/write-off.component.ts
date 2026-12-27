import { Component, computed, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import type { TaxItem } from './document-view.ts';
import { recordSupplyInfo } from './documents-api.ts';
import { TaxInvoiceComponent } from './tax-invoice.component.ts';
import { WriteOffStore } from './write-off-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-write-off',
  imports: [NoticeComponent, TaxInvoiceComponent, ChartLinkComponent],
  template: `
    <span class="muted">{{ item().said }}</span>
    @if (asking()) {
      <form (submit)="send($event)">
        @if (item().due) {
          <p>Give up claiming this GST? It is added to the cost in the line's account, dated {{ openDay() || 'today' }}, and leaves your GST returns.</p>
          <label>
            Why will it not be claimed?
            <input name="reason" maxlength="500" autocomplete="off" [value]="store.reason()" (input)="write($event)" [attr.aria-invalid]="store.unsaid()" [attr.aria-describedby]="store.unsaid() ? unsaid : null" />
          </label>
          @if (store.unsaid()) {
            <p class="wrong" [id]="unsaid" role="alert">Say why it will not be claimed.</p>
          }
        } @else {
          <p>Undo this write-off? The books get a reversing entry, and the GST can be claimed once its tax invoice is recorded.</p>
        }
        @if (store.stopped(); as stopped) {
          <app-notice wrong>{{ stopped.said }} <app-chart-link [said]="stopped.said" /></app-notice>
        }
        <div>
          <button type="submit" [disabled]="store.sending()">{{ label() }}</button>
          <button type="button" class="quiet" data-keep [disabled]="store.sending()" (click)="ask(false)">{{ item().due ? 'Cancel' : 'Keep it' }}</button>
        </div>
      </form>
    } @else {
      <div>
        @if (invoice()) {
          <app-tax-invoice what="bill" [save]="holdTaxInvoice" (done)="received.emit($event)" />
        }
        @if (item().due || item().undo) {
          <button type="button" class="quiet" data-ask (click)="ask(true)">{{ item().due ? 'Write off GST' : 'Undo write-off' }}</button>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--s2);
      justify-items: start;
      margin-top: var(--s2);
      font-weight: 400;
    }
    form {
      display: grid;
      gap: var(--s3);
      max-width: 34rem;
    }
    p {
      margin: 0;
    }
    div {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s4);
      align-items: center;
    }
    .wrong {
      color: var(--late);
    }
  `,
})
export class WriteOffComponent {
  readonly bill = input.required<string>();
  readonly item = input.required<TaxItem>();
  readonly invoice = input(false);
  readonly done = output();
  readonly received = output<string>();

  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new WriteOffStore(this.#api);
  protected readonly asking = signal(false);
  protected readonly unsaid = `unsaid-${crypto.randomUUID()}`;
  readonly #year = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? Number(today(now.session.timeZone).slice(0, 4)) : 0;
  });
  protected readonly openDay = computed(() => {
    const day = this.store.stopped()?.openDay;
    return day ? formatDay(day, this.#year()) : '';
  });
  protected readonly label = computed(() => {
    const doing = this.item().due ? 'Write it off' : 'Undo it';
    return this.openDay() ? `${doing}, booked on ${this.openDay()}` : doing;
  });

  protected readonly holdTaxInvoice = (heldOn: string) => recordSupplyInfo(this.#api, this.bill(), heldOn);

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    this.store.forget();
    focusAfterRender(this.#host.nativeElement, asking ? 'input, [data-keep]' : '[data-ask]', this.#injector);
  }

  protected write(event: Event): void {
    this.store.reason.set((event.target as HTMLInputElement).value);
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    const { due, id } = this.item();
    const before = this.openDay();
    const sent = due ? this.store.writeOff(this.bill(), due, this.#year()) : this.store.undo(this.bill(), id, this.#year());
    if ((await sent) === 'done') return this.done.emit();
    if (this.openDay() && this.openDay() !== before) focusAfterRender(this.#host.nativeElement, '[data-keep]', this.#injector);
  }
}
