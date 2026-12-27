import { Component, computed, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { VoidStore, voidLabel } from './void-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-void-bill',
  imports: [NoticeComponent, ChartLinkComponent],
  template: `
    @if (asking()) {
      <form (submit)="send($event)">
        <p>
          @if (kept()) {
            This bill is void, but its reversal is not in the books.
          } @else if (unbooked()) {
            The ledger did not take this bill, so there is nothing to reverse. Voiding takes it off what you owe. It cannot be undone.
          } @else {
            Voiding takes this bill off what you owe and reverses it in the books: {{ total() }}, dated {{ openDay() || day() }}, with its GST. It cannot be undone.
          }
        </p>
        @if (!kept()) {
          <label>
            Why is it void?
            <input name="reason" maxlength="500" autocomplete="off" [value]="store.reason()" (input)="write($event)" [attr.aria-invalid]="store.unsaid()" [attr.aria-describedby]="store.unsaid() ? 'void-unsaid' : null" />
          </label>
          @if (store.unsaid()) {
            <p class="wrong" id="void-unsaid" role="alert">Say why it is void.</p>
          }
        }
        @if (store.stopped(); as stopped) {
          <app-notice wrong>{{ stopped.said }} <app-chart-link [said]="stopped.said" /></app-notice>
        }
        <div>
          <button type="submit" [disabled]="store.sending()">{{ label(kept(), openDay()) }}</button>
          <button type="button" class="quiet" data-keep [disabled]="store.sending()" (click)="ask(false)">Keep it</button>
        </div>
      </form>
    } @else {
      <button type="button" class="quiet" data-ask (click)="ask(true)">{{ label(kept()) }}</button>
    }
  `,
  styles: `
    :host {
      display: block;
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
export class VoidBillComponent {
  readonly id = input.required<string>();
  readonly total = input.required<string>();
  readonly day = input.required<string>();
  readonly kept = input('');
  readonly unbooked = input(false);
  readonly done = output();
  protected readonly label = voidLabel;

  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new VoidStore(inject(API));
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
    focusAfterRender(this.#host.nativeElement, asking ? 'input, [type=submit]' : '[data-ask]', this.#injector);
  }

  protected write(event: Event): void {
    this.store.reason.set((event.target as HTMLInputElement).value);
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    const before = this.openDay();
    if ((await this.store.send(this.id(), this.#year(), this.kept())) === 'done') return this.done.emit();
    if (this.openDay() && this.openDay() !== before) focusAfterRender(this.#host.nativeElement, '[data-keep]', this.#injector);
  }
}
