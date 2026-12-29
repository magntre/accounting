import { Component, computed, effect, ElementRef, inject, Injector, input, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { approvable, showHours, standing } from '../days.ts';
import { OutOfDateComponent } from '../runs/out-of-date.component.ts';
import { API, SESSION } from '../services.ts';
import { editing, LeaveStore } from './leave-state.ts';
import { partDaySaid } from '../working-day/working-day.ts';
import { kindName } from './leave.ts';

type At = NonNullable<ReturnType<typeof editing>>;

@Component({
  selector: 'app-leave',
  imports: [NoticeComponent, OutOfDateComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Leave">
      @let now = store.state();
      @if (now.kind === 'failed') {
        @if (now.problem) {
          <app-notice wrong>{{ now.problem }}</app-notice>
        }
        <app-notice wrong>
          The leave could not be loaded.
          @if (now.reference) {
            Reference: {{ now.reference }}
          }
        </app-notice>
        <button type="button" (click)="store.reload()">Try again</button>
      } @else if (now.kind === 'ready') {
        @let shown = now.view;
        @if (maySay) {
          <p><a routerLink="/working-day">Would the day have been worked?</a></p>
        }
        @if (now.problem) {
          <app-notice wrong>{{ now.problem }}</app-notice>
        }
        <p class="periods">
          <a routerLink="." [queryParams]="{ day: shown.previous }">Earlier weeks</a>
          <strong>{{ day(shown.from) }} to {{ day(shown.to) }}</strong>
          <a routerLink="." [queryParams]="{ day: shown.next }">Later weeks</a>
        </p>
        <app-out-of-date [runs]="shown.outOfDate" />
        @if (shown.entries.length) {
          <table class="rows">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Name</th>
                <th scope="col">Leave</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              @for (listed of shown.entries; track listed.id) {
                <tr>
                  <td class="day">{{ day(listed.date) }}</td>
                  <td>{{ listed.name }} <span class="muted">{{ listed.role }}</span></td>
                  <td>
                    @if (listed.leave; as leave) {
                      <div>{{ kind(leave.kind) }}, {{ hours(leave.takenSeconds) }} hours</div>
                      @if (leave.partDay; as partDay) {
                        <div>{{ partDaySaid(partDay) }}</div>
                      }
                      <div class="muted">{{ standing(leave) }}</div>
                    } @else {
                      <span class="muted">For an owner to sort out</span>
                    }
                  </td>
                  <td>
                    @if (listed.mayCorrect) {
                      <button class="quiet" type="button" [attr.data-opener]="listed.employmentId + ' ' + listed.date" [attr.aria-label]="'Change ' + listed.name + ', ' + day(listed.date)" (click)="store.pick({ correcting: listed.id })">Change</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p>No leave in these weeks.</p>
        }
        @if (shown.entry && !forms().length) {
          <p><button type="button" data-opener="add" (click)="store.pick({ correcting: undefined })">Add leave</button></p>
        }
        @for (at of forms(); track at.correcting?.id) {
          <form class="pair" (submit)="save(at, $event)">
            @if (at.correcting; as old) {
              <h2>{{ old.name }}, {{ day(old.date) }}</h2>
            } @else {
              <h2>Add leave</h2>
              <label>
                Name
                <select #first name="employmentId">
                  <option value="">Choose</option>
                  @for (employment of at.form.employments; track employment.id) {
                    <option [value]="employment.id">{{ employment.name }}, {{ employment.role }}</option>
                  }
                </select>
              </label>
              <label>
                Day
                <input name="date" type="date" [min]="at.form.earliest" [max]="at.last" />
              </label>
            }
            <label>
              Kind
              <select #first name="kind">
                <option value="">Choose</option>
                @for (one of at.form.kinds; track one) {
                  <option [value]="one" [selected]="one === at.correcting?.leave?.kind">{{ kind(one) }}</option>
                }
              </select>
            </label>
            <label>
              Hours
              <input name="hours" autocomplete="off" [value]="at.correcting?.leave ? hours(at.correcting.leave.takenSeconds) : ''" />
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
    .periods {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s4);
    }
    h2 {
      grid-column: 1 / -1;
      margin: var(--s3) 0 0;
      font-size: var(--body);
    }
  `,
})
export class LeaveComponent {
  readonly shownDay = input<string | undefined>(undefined, { alias: 'day' });
  protected readonly store = new LeaveStore(inject(API));
  protected readonly forms = computed(() => {
    const at = editing(this.store.state());
    return at ? [at] : [];
  });
  protected readonly hours = showHours;
  protected readonly kind = kindName;
  protected readonly partDaySaid = partDaySaid;
  protected readonly standing = standing;
  protected readonly approvable = approvable;
  protected readonly maySay: boolean;
  private readonly firstField = viewChild<ElementRef<HTMLSelectElement>>('first');
  readonly #year = new Date().getFullYear();
  readonly #host: HTMLElement = inject(ElementRef).nativeElement;
  readonly #injector = inject(Injector);

  constructor() {
    const session = inject(SESSION).state();
    this.maySay = session.kind === 'signed-in' && session.session.permissions.includes('leave.approve');
    effect(() => {
      const day = this.shownDay();
      untracked(() => void this.store.load(day));
    });
    effect(() => this.firstField()?.nativeElement.focus());
  }

  protected async save(at: At, event: Event): Promise<void> {
    event.preventDefault();
    const fields = new FormData(event.target as HTMLFormElement);
    const typed = (name: string) => String(fields.get(name) ?? '');
    await this.store.save({ employmentId: typed('employmentId'), date: typed('date'), kind: typed('kind'), hours: typed('hours') });
    this.#focus(at);
  }

  protected cancel(at: At): void {
    this.store.pick(undefined);
    this.#focus(at);
  }

  #focus({ correcting }: At): void {
    const opener = correcting ? `${correcting.employmentId} ${correcting.date}` : 'add';
    if (!this.forms().length) focusAfterRender(this.#host, `[data-opener="${opener}"]`, this.#injector);
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
