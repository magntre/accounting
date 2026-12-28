import { Component, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { API } from '../services.ts';
import { NumberStore } from './add-number-state.ts';

@Component({
  selector: 'app-add-number',
  imports: [NoticeComponent],
  template: `
    @if (asking()) {
      <form novalidate (submit)="send($event)" (keydown.escape)="ask(false)">
        <label>
          Bill number
          <input name="number" maxlength="50" autocomplete="off" [value]="store.number()" (input)="write($event)" />
        </label>
        <p class="muted">A number is added once. Check it against the bill.</p>
        @if (store.stopped()) {
          <app-notice wrong>{{ store.stopped() }}</app-notice>
        }
        <div>
          <button type="submit" [disabled]="store.sending()">Add the number</button>
          <button type="button" class="quiet" [disabled]="store.sending()" (click)="ask(false)">Cancel</button>
        </div>
      </form>
    } @else {
      <button type="button" class="quiet" data-ask (click)="ask(true)">Add the bill number</button>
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
    label {
      display: grid;
      gap: var(--s1);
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
export class AddNumberComponent {
  readonly id = input.required<string>();
  readonly done = output();

  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new NumberStore(inject(API));
  protected readonly asking = signal(false);

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    this.store.forget();
    focusAfterRender(this.#host.nativeElement, asking ? 'input' : '[data-ask]', this.#injector);
  }

  protected write(event: Event): void {
    this.store.number.set((event.target as HTMLInputElement).value);
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    if ((await this.store.send(this.id())) === 'done') this.done.emit();
  }
}
