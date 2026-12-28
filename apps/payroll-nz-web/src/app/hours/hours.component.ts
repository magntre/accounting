import { Component, computed, effect, inject, input, untracked, viewChild, type ElementRef } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { approvable, showHours, standing } from '../days.ts';
import { changedSaid } from '../runs/runs.ts';
import { API } from '../services.ts';
import { editing, HoursStore } from './hours-state.ts';
import { weekdays } from './hours.ts';

@Component({
  selector: 'app-hours',
  imports: [NoticeComponent, PageComponent, RouterLink],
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
        @for (run of shown.outOfDate; track run.id) {
          <app-notice wrong>
            Changed after the <a routerLink="/pay-run" [queryParams]="{ id: run.id }">pay run of {{ day(run.from) }} to {{ day(run.to) }}</a> was calculated:
            {{ changed(run.changed) }}. Calculate it again to bring the pay up to date.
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
                          <div>{{ hours(record.ordinaryHundredths) }}</div>
                          @if (record.overtimeHundredths !== '0') {
                            <div>+ {{ hours(record.overtimeHundredths) }} overtime</div>
                          }
                          <div class="muted">{{ standing(record) }}</div>
                        }
                        @if (cell.mayEnter) {
                          <button class="quiet" type="button" [attr.aria-label]="(cell.record ? 'Change ' : 'Enter ') + row.name + ', ' + day(cell.date)" (click)="store.pick({ employmentId: row.employmentId, date: cell.date })">
                            {{ cell.record ? 'Change' : 'Enter' }}
                          </button>
                        }
                      </td>
                    }
                    <td>
                      <div>{{ hours(row.totals.ordinaryHundredths) }}</div>
                      @if (row.totals.overtimeHundredths !== '0') {
                        <div>+ {{ hours(row.totals.overtimeHundredths) }} overtime</div>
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
          <form class="pair" (submit)="$event.preventDefault(); store.save(ordinary.value, overtime.value)">
            <h2>{{ at.row.name }}, {{ day(at.cell.date) }}</h2>
            <label>
              Ordinary hours
              <input #ordinary inputmode="decimal" autocomplete="off" [value]="at.cell.record ? hours(at.cell.record.ordinaryHundredths) : ''" />
            </label>
            <label>
              Overtime hours
              <input #overtime inputmode="decimal" autocomplete="off" [value]="at.cell.record ? hours(at.cell.record.overtimeHundredths) : ''" />
            </label>
            <p>
              <button class="go" type="submit" [disabled]="now.busy">Save</button>
              <button type="button" (click)="store.pick(undefined)">Cancel</button>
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
  protected readonly changed = changedSaid;
  private readonly firstField = viewChild<ElementRef<HTMLInputElement>>('ordinary');
  readonly #year = new Date().getFullYear();

  constructor() {
    effect(() => {
      const day = this.shownDay();
      untracked(() => void this.store.load(day));
    });
    effect(() => this.firstField()?.nativeElement.focus());
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
