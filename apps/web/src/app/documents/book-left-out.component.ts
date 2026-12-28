import { Component, computed, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { BookLeftOutStore } from './paid-other-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-book-left-out',
  imports: [NoticeComponent, ChartLinkComponent],
  template: `
    @if (asking()) {
      <p>Book this payment of {{ amount() }} after all? The invoice owes that much less, and the books get an entry for it.</p>
      @if (store.stopped(); as stopped) {
        <app-notice wrong>{{ stopped.said }} <app-chart-link [said]="stopped.said" /></app-notice>
      }
      <div>
        <button type="button" [disabled]="store.sending()" (click)="send()">{{ openDay() ? 'Book it on ' + openDay() : 'Book it' }}</button>
        <button type="button" class="quiet" data-keep [disabled]="store.sending()" (click)="ask(false)">Leave it out</button>
      </div>
    } @else {
      <button type="button" class="quiet" data-ask (click)="ask(true)">Book it after all</button>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--s2);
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
export class BookLeftOutComponent {
  readonly document = input.required<string>();
  readonly payment = input.required<string>();
  readonly amount = input.required<string>();
  readonly done = output();

  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new BookLeftOutStore(inject(API));
  protected readonly asking = signal(false);
  readonly #year = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? Number(today(now.session.timeZone).slice(0, 4)) : 0;
  });
  protected readonly openDay = computed(() => {
    const day = this.store.stopped()?.openDay;
    return day ? formatDay(day, this.#year()) : '';
  });

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    this.store.forget();
    focusAfterRender(this.#host.nativeElement, asking ? '[data-keep]' : '[data-ask]', this.#injector);
  }

  protected async send(): Promise<void> {
    const before = this.openDay();
    if ((await this.store.send(this.document(), this.payment(), this.#year())) === 'done') return this.done.emit();
    if (this.openDay() && this.openDay() !== before) focusAfterRender(this.#host.nativeElement, '[data-keep]', this.#injector);
  }
}
