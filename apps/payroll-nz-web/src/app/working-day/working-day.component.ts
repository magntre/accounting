import { Component, effect, inject, input, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { showHours } from '../days.ts';
import { API } from '../services.ts';
import { WorkingDayStore } from './working-day-state.ts';
import { hoursLabels, offered, said, suggestion } from './working-day.ts';

@Component({
  selector: 'app-working-day',
  imports: [NoticeComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Would the day have been worked?">
      <p><a routerLink="/leave">Back to leave</a></p>
      @let now = store.state();
      @if (now.kind === 'failed') {
        @if (now.problem) {
          <app-notice wrong>{{ now.problem }}</app-notice>
        }
        <app-notice wrong>
          The day could not be loaded.
          @if (now.reference) {
            Reference: {{ now.reference }}
          }
        </app-notice>
        <button type="button" (click)="store.reload()">Try again</button>
      } @else if (now.kind === 'ready') {
        @if (now.problem) {
          <app-notice wrong>{{ now.problem }}</app-notice>
        }
        <form class="pair" (submit)="look($event)">
          <label>
            Name
            <select name="employment">
              <option value="">Choose</option>
              @for (employment of now.view.employments; track employment.id) {
                <option [value]="employment.id" [selected]="employment.id === employmentId()">{{ employment.name }}, {{ employment.role }}</option>
              }
            </select>
          </label>
          <label>
            Day
            <input name="date" type="date" [value]="date() ?? ''" />
          </label>
          <p><button type="submit">Look up</button></p>
        </form>
        @if (now.view.found; as found) {
          <h2>{{ day(found.date) }}</h2>
          <p>{{ suggestion(found.proposal) }}</p>
          @if (found.answer; as answer) {
            <p>Confirmed by {{ answer.confirmedBy }}: {{ said(answer) }}. “{{ answer.reason }}”</p>
          }
          <form class="pair" (submit)="save($event)">
            <fieldset>
              <legend>Would the day have been worked?</legend>
              <label class="check"><input type="radio" name="working" value="yes" [checked]="found.answer?.working === true" /> Yes</label>
              <label class="check"><input type="radio" name="working" value="no" [checked]="found.answer?.working === false" /> No</label>
            </fieldset>
            @let labels = hoursLabels(!!found.partWorked, found.proposal);
            <label>
              {{ labels.hours }}
              <input name="hours" inputmode="decimal" autocomplete="off" [value]="found.answer?.payHundredths ? hours(found.answer!.payHundredths!) : ''" />
            </label>
            <label>
              {{ labels.overtime }}
              <input name="overtime" inputmode="decimal" autocomplete="off" [value]="found.answer?.overtimeHundredths ? hours(found.answer!.overtimeHundredths!) : ''" />
            </label>
            <label class="check"><input type="checkbox" name="average" [checked]="found.answer?.averagePay === true" /> Pay average daily pay (a year of earnings divided by the days worked or on paid leave) instead</label>
            @if (found.partWorked; as part) {
              <fieldset>
                <legend>Part of the day was worked and the rest is sick leave. How is the rest paid?</legend>
                @for (one of offered(part.sickDay); track one.choice) {
                  <label class="check">
                    <input type="radio" name="partDay" [value]="one.choice" [checked]="found.answer?.partDay === one.choice" />
                    <span>{{ one.name }}<span class="muted">. {{ one.note }}</span></span>
                  </label>
                }
              </fieldset>
            }
            <label>
              Why
              <input name="reason" maxlength="200" autocomplete="off" />
            </label>
            <p><button class="go" type="submit" [disabled]="now.busy">{{ found.answer ? 'Change the answer' : 'Confirm' }}</button></p>
          </form>
        }
      } @else {
        <p class="muted" role="status">Loading…</p>
      }
    </app-page>
  `,
  styles: `
    fieldset,
    h2 {
      grid-column: 1 / -1;
    }
    h2 {
      margin: var(--s3) 0 0;
      font-size: var(--body);
    }
  `,
})
export class WorkingDayComponent {
  readonly employmentId = input<string | undefined>(undefined, { alias: 'employment' });
  readonly date = input<string | undefined>(undefined, { alias: 'day' });
  protected readonly store = new WorkingDayStore(inject(API));
  protected readonly hours = showHours;
  protected readonly suggestion = suggestion;
  protected readonly said = said;
  protected readonly offered = offered;
  protected readonly hoursLabels = hoursLabels;
  readonly #router = inject(Router);
  readonly #year = new Date().getFullYear();

  constructor() {
    effect(() => {
      const employmentId = this.employmentId();
      const date = this.date();
      untracked(() => void this.store.open(employmentId && date ? { employmentId, date } : undefined));
    });
  }

  protected look(event: Event): void {
    event.preventDefault();
    const fields = new FormData(event.target as HTMLFormElement);
    void this.#router.navigate(['/working-day'], { queryParams: { employment: fields.get('employment'), day: fields.get('date') } });
  }

  protected save(event: Event): void {
    event.preventDefault();
    const fields = new FormData(event.target as HTMLFormElement);
    const typed = (name: string) => String(fields.get(name) ?? '');
    void this.store.save({ working: typed('working'), hours: typed('hours'), overtime: typed('overtime'), average: fields.has('average'), partDay: typed('partDay'), reason: typed('reason') });
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
