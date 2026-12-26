import { Component, input, output } from '@angular/core';
import { dayAfter, filingOf } from './filing-view.ts';
import type { TaxReturnFiling } from '../../../../../libs/api/src/routes.ts';

@Component({
  selector: 'app-filing-form',
  template: `
    <h2 id="filing">Record it as filed</h2>
    <p class="muted">File the return with Inland Revenue first. Then record it here with the figures above. A recorded return is not edited. To add to it later, open it from Recorded returns and record a request to amend.</p>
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
      <button type="submit" [disabled]="sending()">{{ sending() ? 'Recording…' : 'Record as filed' }}</button>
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
  readonly filing = output<TaxReturnFiling>();
  protected first = () => dayAfter(this.end());

  protected send(event: Event, filedOn: string, reference: string, note: string): void {
    event.preventDefault();
    this.filing.emit(filingOf(this.preview(), filedOn, reference, note));
  }
}
