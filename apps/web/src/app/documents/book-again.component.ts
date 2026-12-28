import { Component, inject, input, output } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { movedDay } from '../moved-words.ts';
import { RefusedStore } from '../overview/refused-state.ts';
import { API } from '../services.ts';

@Component({
  selector: 'app-book-again',
  imports: [NoticeComponent],
  template: `
    @let line = store.state().line;
    @if (line?.problem) {
      <app-notice wrong>{{ line!.problem }}</app-notice>
    }
    @if (line?.moved) {
      <p>The books are closed for its day. It will be booked on {{ movedTo(line!.moved!) }}, the first day that is open. Reports up to the day before stay as they are.</p>
    }
    <button type="button" class="go" [disabled]="store.state().busy" (click)="book(line?.moved)">
      {{ line?.moved ? 'Book it on ' + movedTo(line!.moved!) : 'Book it again' }}
    </button>
  `,
  styles: `
    :host {
      display: grid;
      justify-items: start;
      gap: var(--s3);
    }
    p {
      margin: 0;
    }
  `,
})
export class BookAgainComponent {
  readonly posting = input.required<string>();
  readonly done = output<void>();
  readonly #api = inject(API);
  protected readonly store = new RefusedStore(this.#api, () => this.done.emit());
  protected readonly movedTo = movedDay;

  protected book(bookOn?: string): void {
    void this.store.again({ posting: this.posting(), step: 'bill' }, bookOn);
  }
}
