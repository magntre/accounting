import { Component, computed, input, model } from '@angular/core';
import { RouterLink } from '@angular/router';
import { canTick, reasonSaid, toggled, type Cannot, type Runs, type Ticked } from './runs.ts';

@Component({
  selector: 'app-leave-out',
  imports: [RouterLink],
  template: `
    @for (one of paid(); track one.employmentId) {
      <p>{{ said(one.reason) }}</p>
      <p class="links">
        <a routerLink="/" [queryParams]="{ day: from() }">Hours for that week</a>
        <a routerLink="/leave" [queryParams]="{ day: from() }">Leave for that week</a>
        @if (person(one.employmentId); as found) {
          <a routerLink="/person" [queryParams]="{ code: found.employee }">{{ found.name }}</a>
        }
      </p>
    }
    @if (tickable().length) {
      <fieldset>
        <legend>Leave out of this run</legend>
        <p>Tick a person to make the run without them. The run then holds no pay for them: you pay them another way.</p>
        @for (one of tickable(); track one.employmentId) {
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
    }
  `,
  styles: `
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    p {
      margin: 0;
    }
    .links {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s4);
      margin: var(--s2) 0;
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
  readonly from = input<string>();
  protected readonly paid = computed(() => this.cannot().filter(({ paid }) => paid));
  protected readonly tickable = computed(() => canTick(this.cannot()));
  readonly #year = new Date().getFullYear();

  protected person(employmentId: string) {
    return this.people().find((one) => one.employmentId === employmentId);
  }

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
