import { Component, computed, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { today } from '../reports/report-texts.ts';
import { SESSION } from '../services.ts';
import { TaxInvoiceStore } from './tax-invoice-state.ts';

@Component({
  selector: 'app-tax-invoice',
  imports: [NoticeComponent],
  template: `
    @if (asking()) {
      <form novalidate (submit)="send($event)">
        <label>
          The day you got the tax invoice
          <input type="date" name="heldOn" [value]="day()" [max]="now()" (input)="write($event)" />
        </label>
        <p>{{ what() === 'refund' ? 'The GST comes off in the return that holds the later of that day and the refund.' : 'The GST is claimed in the return that holds the later of that day and the payment.' }}</p>
        @if (store.stopped()) {
          <app-notice wrong>{{ store.stopped() }}</app-notice>
        }
        <div>
          <button type="submit" class="go" [disabled]="store.sending()">Record it</button>
          <button type="button" class="quiet" [disabled]="store.sending()" (click)="ask(false)">Cancel</button>
        </div>
      </form>
    } @else {
      <button type="button" data-ask (click)="ask(true)">I have the tax invoice for this {{ what() }}</button>
    }
  `,
  styles: `
    :host {
      display: grid;
      justify-items: start;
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
  `,
})
export class TaxInvoiceComponent {
  readonly what = input.required<'bill' | 'line' | 'refund'>();
  readonly save = input.required<(heldOn: string) => Promise<void>>();
  readonly done = output<string>();

  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new TaxInvoiceStore();
  protected readonly asking = signal(false);
  protected readonly day = signal('');
  protected readonly now = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? today(now.session.timeZone) : '';
  });

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    this.day.set(this.now());
    this.store.forget();
    focusAfterRender(this.#host.nativeElement, asking ? 'input' : '[data-ask]', this.#injector);
  }

  protected write(event: Event): void {
    this.day.set((event.target as HTMLInputElement).value);
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    const day = this.day();
    if ((await this.store.record(day, this.save())) === 'done') this.done.emit(day);
  }
}
