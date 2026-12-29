import { Component, computed, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import type { Kind } from './documents-api.ts';
import { TakeBackStore } from './paid-other-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-take-back',
  imports: [FinalYearComponent, NoticeComponent, ChartLinkComponent],
  template: `
    @if (asking()) {
      @if (held()) {
        <p>Take back this use of {{ amount() }} of money held? The invoice is owed again, the money is held again, and the books get a reversing entry.</p>
      } @else if (setOff()) {
        <p>Take back this set-off of {{ amount() }}? It is undone on both bills, and the books get a reversing entry.</p>
      } @else if (kind() === 'sales') {
        <p>Take back this refund of {{ amount() }}? The invoice owes that money back again, and the books get a reversing entry.</p>
      } @else {
        <p>Take back this payment of {{ amount() }}? The bill is owed again, and the books get a reversing entry.</p>
      }
      <app-final-year [date]="lands()" />
      @if (store.stopped(); as stopped) {
        <app-notice wrong>{{ stopped.said }} <app-chart-link [said]="stopped.said" /></app-notice>
      }
      <div>
        <button type="button" [disabled]="store.sending()" (click)="send()">{{ openDay() ? 'Take it back, booked on ' + openDay() : 'Take it back' }}</button>
        <button type="button" class="quiet" data-keep [disabled]="store.sending()" (click)="ask(false)">Keep it</button>
      </div>
    } @else {
      <button type="button" data-ask (click)="ask(true)">Take back</button>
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
export class TakeBackComponent {
  readonly document = input.required<string>();
  readonly kind = input<Kind>('purchases');
  readonly payment = input.required<string>();
  readonly amount = input.required<string>();
  readonly setOff = input(false);
  readonly held = input(false);
  readonly on = input.required<string>();
  readonly done = output();

  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new TakeBackStore(inject(API));
  protected readonly asking = signal(false);
  readonly #year = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? Number(today(now.session.timeZone).slice(0, 4)) : 0;
  });
  protected readonly openDay = computed(() => {
    const day = this.store.stopped()?.openDay;
    return day ? formatDay(day, this.#year()) : '';
  });

  protected readonly lands = computed(() => this.store.stopped()?.openDay ?? this.on());

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    this.store.forget();
    focusAfterRender(this.#host.nativeElement, asking ? '[data-keep]' : '[data-ask]', this.#injector);
  }

  protected async send(): Promise<void> {
    const before = this.openDay();
    if ((await this.store.send(this.document(), this.payment(), this.#year(), this.kind())) === 'done') return this.done.emit();
    if (this.openDay() && this.openDay() !== before) focusAfterRender(this.#host.nativeElement, '[data-keep]', this.#injector);
  }
}
