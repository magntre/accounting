import { Component, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { NotHeldStore } from './not-held-state.ts';

@Component({
  selector: 'app-not-held',
  imports: [NoticeComponent],
  template: `
    @if (asking()) {
      <p>Set the tax invoice to not held? {{ what() === 'refund' ? 'The GST of this refund stays out of GST returns' : 'The GST of this ' + what() + ' is not claimed' }} until you record the tax invoice again.</p>
      @if (store.stopped()) {
        <app-notice wrong>{{ store.stopped() }}</app-notice>
      }
      <div>
        <button type="button" [disabled]="store.sending()" (click)="send()">Set to not held</button>
        <button type="button" class="quiet" data-keep [disabled]="store.sending()" (click)="ask(false)">Keep it held</button>
      </div>
    } @else {
      <button type="button" class="quiet" data-ask (click)="ask(true)">I do not have the tax invoice for this {{ what() }}</button>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--s3);
      justify-items: start;
      font-weight: 400;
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
export class NotHeldComponent {
  readonly what = input.required<'bill' | 'line' | 'refund'>();
  readonly save = input.required<() => Promise<void>>();
  readonly done = output();

  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new NotHeldStore();
  protected readonly asking = signal(false);

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    this.store.forget();
    focusAfterRender(this.#host.nativeElement, asking ? '[data-keep]' : '[data-ask]', this.#injector);
  }

  protected async send(): Promise<void> {
    if ((await this.store.withdraw(this.save())) === 'done') this.done.emit();
  }
}
