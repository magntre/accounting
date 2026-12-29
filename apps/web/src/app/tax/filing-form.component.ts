import { Component, input, output } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { dayAfter, filingOf, roundingBooked } from './filing-view.ts';
import type { Moved, TaxReturnFiling } from '../../../../../libs/api/src/routes.ts';

@Component({
  selector: 'app-filing-form',
  imports: [NoticeComponent],
  template: `
    <h2 id="filing">Record it as filed</h2>
    <p class="muted">File the return with Inland Revenue first. Then record it here with these figures. A recorded return is not edited. To add to it later, open it from Recorded returns and record a request to amend.</p>
    <form aria-labelledby="filing" (submit)="send($event, on.value, reference.value, note.value)">
      <label>
        Date Inland Revenue got it
        <input #on type="date" required [min]="first()" [max]="today()" />
      </label>
      <label>
        Reference (optional)
        <input #reference type="text" maxlength="100" autocomplete="off" />
      </label>
      <label>
        Note (optional)
        <textarea #note rows="2" maxlength="500"></textarea>
      </label>
      @if (moved() || rounded()) {
        <app-notice>
          @if (rounded()) {
            <span>{{ booked }}</span>
          }
          @if (moved(); as late) {
            @for (words of movedWords(late, end()); track $index) {
              <span>{{ words }}</span>
            }
          }
        </app-notice>
      }
      <button type="submit" [disabled]="sending() || waiting()">{{ sending() ? 'Recording…' : moved() ? 'Record as filed, booked on ' + movedDay(moved()!.bookedOn) : 'Record as filed' }}</button>
    </form>
  `,
  styles: `
    :host {
      display: block;
      margin-top: var(--s6);
    }
    form {
      display: grid;
      gap: var(--s4);
      justify-items: start;
      margin-top: var(--s3);
      max-width: 24rem;
    }
    label,
    textarea,
    input {
      width: 100%;
    }
    span {
      display: block;
    }
    label {
      display: grid;
      gap: var(--s1);
    }
  `,
})
export class FilingFormComponent {
  readonly preview = input.required<string>();
  readonly end = input.required<string>();
  readonly today = input.required<string>();
  readonly sending = input(false);
  readonly waiting = input(false);
  readonly moved = input<Moved>();
  readonly rounded = input(false);
  readonly filing = output<TaxReturnFiling>();
  protected readonly booked = roundingBooked;
  protected readonly movedWords = movedWords;
  protected readonly movedDay = movedDay;
  protected first = () => dayAfter(this.end());

  protected send(event: Event, filedOn: string, reference: string, note: string): void {
    event.preventDefault();
    this.filing.emit(filingOf(this.preview(), filedOn, reference, note, this.moved()?.bookedOn));
  }
}
