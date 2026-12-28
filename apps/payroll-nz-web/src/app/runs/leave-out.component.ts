import { Component, input, model } from '@angular/core';
import { reasonSaid, toggled, type Cannot, type Runs, type Ticked } from './runs.ts';

@Component({
  selector: 'app-leave-out',
  template: `
    <fieldset>
      <legend>Leave out of this run</legend>
      <p>Tick a person to make the run without them. The run then holds no pay for them: you pay them another way.</p>
      @for (one of cannot(); track one.employmentId) {
        <label class="check">
          <input type="checkbox" [checked]="has(one.employmentId)" (change)="tick(one.employmentId)">
          <span>{{ said(one.reason) }}</span>
        </label>
        @if (has(one.employmentId)) {
          <label class="note">Note on why (optional). It is not a record of a payment.
            <input maxlength="200" [value]="ticked()[one.employmentId]" (input)="write(one.employmentId, $event)">
          </label>
        }
      }
    </fieldset>
  `,
  styles: `
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
      border: 0;
      margin: 0;
      padding: 0;
    }
    p {
      margin: 0;
    }
    .note {
      display: flex;
      flex-direction: column;
      gap: var(--s1);
    }
  `,
})
export class LeaveOutComponent {
  readonly cannot = input.required<readonly Cannot[]>();
  readonly people = input.required<Runs['people']>();
  readonly ticked = model.required<Ticked>();
  readonly #year = new Date().getFullYear();

  protected has(employmentId: string): boolean {
    return Object.hasOwn(this.ticked(), employmentId);
  }

  protected tick(employmentId: string): void {
    this.ticked.update((all) => toggled(all, employmentId));
  }

  protected write(employmentId: string, event: Event): void {
    const note = (event.target as HTMLInputElement).value;
    this.ticked.update((all) => ({ ...all, [employmentId]: note }));
  }

  protected said(reason: string): string {
    return reasonSaid(reason, this.people(), this.#year);
  }
}
