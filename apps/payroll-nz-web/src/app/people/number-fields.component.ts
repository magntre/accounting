import { Component, input } from '@angular/core';
import { numbers, type Person } from './people.ts';

@Component({
  selector: 'app-number-fields',
  template: `
    @for (number of numbers; track number.key) {
      @let held = person()?.[number.key];
      <fieldset>
        <legend>{{ number.label }}</legend>
        <label class="check">
          <input type="radio" [name]="number.key + 'State'" value="given-and-valid" [checked]="held?.state === 'given-and-valid'" />
          They have given it and it is valid
        </label>
        <label class="check">
          <input type="radio" [name]="number.key + 'State'" value="not-given" [checked]="held?.state === 'not-given'" />
          They have not given it
        </label>
        <div class="given">
          <p class="muted">The full number is not stored here.</p>
          <label>
            Last {{ number.digits }} digits
            <input [name]="number.key + 'Digits'" inputmode="numeric" autocomplete="off" [attr.maxlength]="number.digits" [value]="held?.lastDigits ?? ''" />
          </label>
          <label>
            Where you keep the full number, such as folder-3
            <input [name]="number.key + 'Reference'" autocomplete="off" maxlength="64" [value]="held?.reference ?? ''" />
          </label>
        </div>
      </fieldset>
    }
  `,
  styles: `
    :host,
    fieldset,
    .given {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    fieldset:not(:has([value='given-and-valid']:checked)) .given {
      display: none;
    }
    label:not(.check) {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--s1);
    }
    p {
      margin: 0;
    }
  `,
})
export class NumberFieldsComponent {
  readonly person = input<Person>();
  protected readonly numbers = numbers;
}
