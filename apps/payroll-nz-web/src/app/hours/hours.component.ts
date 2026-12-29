import { Component, computed, effect, ElementRef, inject, Injector, input, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { approvable, showHours, standing } from '../days.ts';
import { OutOfDateComponent } from '../runs/out-of-date.component.ts';
import { API } from '../services.ts';
import { editing, HoursStore } from './hours-state.ts';
import { weekdays } from './hours.ts';

type At = NonNullable<ReturnType<typeof editing>>;

@Component({
  selector: 'app-hours',
  imports: [NoticeComponent, OutOfDateComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Hours">
      @let now = store.state();
      @if (now.kind === 'failed') {
        @if (now.problem) {
          <app-notice wrong>{{ now.problem }}</app-notice>
        }
        <app-notice wrong>
          The week could not be loaded.
          @if (now.reference) {
            Reference: {{ now.reference }}
          }
        </app-notice>
        <button type="button" (click)="store.reload()">Try again</button>
      } @else if (now.kind === 'ready') {
        @let shown = now.view;
        @if (now.problem) {
          <app-notice wrong>{{ now.problem }}</app-notice>
        }
        <p class="weeks">
          <a routerLink="." [queryParams]="{ day: shown.previous }">Earlier week</a>
          <strong>{{ day(shown.from) }} to {{ day(shown.to) }}</strong>
          <a routerLink="." [queryParams]="{ day: shown.next }">Later week</a>
        </p>
        <app-out-of-date [runs]="shown.outOfDate" />
        @if (shown.unrated?.length) {
          <app-notice wrong>
            No overtime rate for {{ shown.unrated.join(', ') }} on a day with overtime. The hours are kept, but a pay run will refuse
            to work out this pay until it is settled. If a rate was agreed, ask whoever set up your payroll to add it to the employment terms; if the
            time was not overtime, correct the hours.
          </app-notice>
        }
        @if (shown.rows.length) {
          <div class="wide">
            <table class="rows">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  @for (date of shown.days; track date) {
                    <th scope="col">{{ weekdays[$index] }} {{ day(date) }}</th>
                  }
                  <th scope="col">Total</th>
                </tr>
              </thead>
              <tbody>
                @for (row of shown.rows; track row.employmentId) {
                  <tr>
                    <th scope="row">{{ row.name }} <span class="muted">{{ row.role }}</span></th>
                    @for (cell of row.cells; track cell.date) {
                      <td>
                        @if (cell.record; as record) {
                          <div>{{ hours(record.ordinarySeconds) }}</div>
                          @if (record.overtimeSeconds !== '0') {
                            <div>+ {{ hours(record.overtimeSeconds) }} overtime</div>
                          }
                          @if (record.noOvertimeRate) {
                            <div>No overtime rate</div>
                          }
                          <div class="muted">{{ standing(record) }}</div>
                        }
                        @if (cell.mayEnter) {
                          <button class="quiet" type="button" [attr.data-opener]="row.employmentId + ' ' + cell.date" [attr.aria-label]="(cell.record ? 'Change ' : 'Enter ') + row.name + ', ' + day(cell.date)" (click)="store.pick({ employmentId: row.employmentId, date: cell.date })">
                            {{ cell.record ? 'Change' : 'Enter' }}
                          </button>
                        }
                      </td>
                    }
                    <td>
                      <div>{{ hours(row.totals.ordinarySeconds) }}</div>
                      @if (row.totals.overtimeSeconds !== '0') {
                        <div>+ {{ hours(row.totals.overtimeSeconds) }} overtime</div>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p>Nobody is employed in this week.</p>
        }
        @for (at of forms(); track at.row.employmentId + at.cell.date) {
          <form class="pair" (submit)="$event.preventDefault(); save(at, ordinary.value, overtime.value)">
            <h2>{{ at.row.name }}, {{ day(at.cell.date) }}</h2>
            <label>
              Ordinary hours
              <input #ordinary autocomplete="off" [value]="at.cell.record ? hours(at.cell.record.ordinarySeconds) : ''" />
            </label>
            <label>
              Overtime hours
              <input #overtime autocomplete="off" [value]="at.cell.record ? hours(at.cell.record.overtimeSeconds) : ''" />
            </label>
            <p>
              <button class="go" type="submit" [disabled]="now.busy">Save</button>
              <button type="button" (click)="cancel(at)">Cancel</button>
            </p>
          </form>
        }
        @if (shown.mayApprove.length) {
          <p><button type="button" [disabled]="now.busy" (click)="store.approve()">Approve {{ approvable(shown.mayApprove).length }} waiting</button></p>
        }
      } @else {
        <p class="muted" role="status">Loading…</p>
      }
    </app-page>
  `,
  styles: `
    .weeks {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s4);
    }
    .wide {
      overflow-x: auto;
    }
    form p {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
    h2 {
      grid-column: 1 / -1;
      margin: var(--s3) 0 0;
      font-size: var(--body);
    }
  `,
})
export class HoursComponent {
  readonly shownDay = input<string | undefined>(undefined, { alias: 'day' });
  protected readonly store = new HoursStore(inject(API));
  protected readonly forms = computed(() => {
    const at = editing(this.store.state());
    return at ? [at] : [];
  });
  protected readonly weekdays = weekdays;
  protected readonly hours = showHours;
  protected readonly approvable = approvable;
  protected readonly standing = standing;
  private readonly firstField = viewChild<ElementRef<HTMLInputElement>>('ordinary');
  readonly #year = new Date().getFullYear();
  readonly #host: HTMLElement = inject(ElementRef).nativeElement;
  readonly #injector = inject(Injector);

  constructor() {
    effect(() => {
      const day = this.shownDay();
      untracked(() => void this.store.load(day));
    });
    effect(() => this.firstField()?.nativeElement.focus());
  }

  protected async save(at: At, ordinary: string, overtime: string): Promise<void> {
    await this.store.save(ordinary, overtime);
    this.#focus(at);
  }

  protected cancel(at: At): void {
    this.store.pick(undefined);
    this.#focus(at);
  }

  #focus({ row, cell }: At): void {
    if (!this.forms().length) focusAfterRender(this.#host, `[data-opener="${row.employmentId} ${cell.date}"]`, this.#injector);
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
