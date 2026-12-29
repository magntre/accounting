import { Component, computed, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import type { Kind } from './documents-api.ts';
import { UndoCreditStore } from './paid-other-state.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-undo-credit',
  imports: [FinalYearComponent, NoticeComponent],
  template: `
    @if (asking()) {
      @if (debt()) {
        <p>Take back the write-off of {{ amount() }}? The amount is owed again, and the books get a reversing entry.</p>
      } @else {
        <p>Undo credit note {{ number() }} of {{ amount() }}? It no longer counts, and the books get a reversing entry.</p>
      }
      @if (kind() === 'sales' && !debt()) {
        <p>Undo is for a credit note nobody else has. The books cannot tell whether you have sent one, so leave a credit note your customer already has, and send an invoice for the amount instead.</p>
      }
      <app-final-year [date]="lands()" />
      @if (store.stopped(); as stopped) {
        <app-notice wrong>{{ stopped.said }}</app-notice>
      }
      <div>
        <button type="button" [disabled]="store.sending()" (click)="send()">{{ (debt() ? 'Take it back' : 'Undo it') + (openDay() ? ', booked on ' + openDay() : '') }}</button>
        <button type="button" class="quiet" data-keep [disabled]="store.sending()" (click)="ask(false)">Keep it</button>
      </div>
    } @else {
      <button type="button" data-ask [attr.aria-label]="debt() ? 'Take back the write-off' : 'Undo credit note ' + number()" (click)="ask(true)">{{ debt() ? 'Take back' : 'Undo' }}</button>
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
export class UndoCreditComponent {
  readonly document = input.required<string>();
  readonly kind = input<Kind>('purchases');
  readonly credit = input.required<string>();
  readonly number = input.required<string>();
  readonly amount = input.required<string>();
  readonly credits = input.required<readonly { id: string; number: string }[]>();
  readonly on = input.required<string>();
  readonly debt = input(false);
  readonly done = output();

  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new UndoCreditStore(inject(API));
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
    if ((await this.store.send(this.document(), this.credit(), this.#year(), this.kind(), this.credits(), this.debt())) === 'done') return this.done.emit();
    if (this.openDay() && this.openDay() !== before) focusAfterRender(this.#host.nativeElement, '[data-keep]', this.#injector);
  }
}
