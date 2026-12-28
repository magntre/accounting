import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API } from '../services.ts';
import { RunsStore } from './runs-state.ts';
import { LeaveOutComponent } from './leave-out.component.ts';
import { changedSaid, frequencyNames, leaveOutOf, money, reasonSaid, standingOf, type Runs, type Ticked } from './runs.ts';

@Component({
  selector: 'app-runs',
  imports: [LeaveOutComponent, NoticeComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Pay runs">
      @let now = store.state();
      @if (now.kind === 'failed') {
        @if (now.problem) {
          <app-notice wrong>{{ now.problem }}</app-notice>
        }
        <app-notice wrong>
          The pay runs could not be loaded.
          @if (now.reference) {
            Reference: {{ now.reference }}
          }
        </app-notice>
        <button type="button" (click)="store.reload()">Try again</button>
      } @else if (now.kind === 'ready') {
        @let shown = now.view;
        @if (now.problem) {
          <app-notice wrong>
            {{ now.problem }}
            @for (reason of now.reasons; track $index) {
              <div>{{ said(reason, shown.people) }}</div>
            }
          </app-notice>
        }
        @if (shown.runs.length) {
          <table class="rows">
            <thead>
              <tr>
                <th scope="col">Period</th>
                <th scope="col">Pay date</th>
                <th scope="col">People</th>
                <th scope="col" class="amount">Gross</th>
                <th scope="col" class="amount">Net</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              @for (run of shown.runs; track run.id) {
                <tr>
                  <td><a routerLink="/pay-run" [queryParams]="{ id: run.id }">{{ day(run.from) }} to {{ day(run.to) }}</a>&ngsp;<span class="muted">{{ frequencies[run.frequency] }}</span></td>
                  <td class="day">{{ day(run.payDate) }}</td>
                  <td>{{ run.paid }}</td>
                  <td class="amount">{{ money(run.gross) }}</td>
                  <td class="amount">{{ money(run.net) }}</td>
                  <td>{{ standing(run) }}</td>
                </tr>
                @if (run.leftOut.length) {
                  <tr>
                    <td class="muted" colspan="6">Not in this run:
                      @for (person of run.leftOut; track person.employmentId) {
                        {{ person.name }} ({{ person.role }}){{ $last ? '.' : ', ' }}
                      }
                    </td>
                  </tr>
                }
                @if (run.changed.length) {
                  <tr>
                    <td class="muted" colspan="6">{{ changed(run.changed) }}</td>
                  </tr>
                }
              }
            </tbody>
          </table>
        } @else {
          <p>No pay runs here.</p>
        }
        <p class="pages">
          @if (before()) {
            <a routerLink=".">Newest runs</a>
          }
          @if (shown.next) {
            <a routerLink="." [queryParams]="{ before: shown.next }">Older runs</a>
          }
        </p>
        @if (shown.mayRun && !adding()) {
          <p><button type="button" (click)="adding.set(true)">Calculate a run</button></p>
        }
        @if (adding()) {
          <form class="pair" (submit)="calculate($event)">
            <h2>Calculate a run</h2>
            <label>
              Pay cycle
              <select name="frequency">
                @for (cycle of cycles; track cycle[0]) {
                  <option [value]="cycle[0]">{{ cycle[1] }}</option>
                }
              </select>
            </label>
            <label>
              First day of the period
              <input name="from" type="date" />
            </label>
            <label>
              Pay date
              <input name="payDate" type="date" />
            </label>
            <label class="check"><input name="anniversary" type="checkbox" /> A regional anniversary day falls in the period (such a period cannot be calculated here yet)</label>
            @if (now.cannot.length) {
              <app-leave-out [cannot]="now.cannot" [people]="shown.people" [(ticked)]="ticked" />
            }
            <p>
              <button class="go" type="submit" [disabled]="now.busy">Calculate</button>
              <button type="button" (click)="adding.set(false)">Cancel</button>
            </p>
          </form>
        }
      } @else {
        <p class="muted" role="status">Loading…</p>
      }
    </app-page>
  `,
  styles: `
    form p {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
    .pages {
      display: flex;
      gap: var(--s4);
    }
    app-leave-out {
      display: block;
      grid-column: 1 / -1;
    }
    h2 {
      grid-column: 1 / -1;
      margin: var(--s3) 0 0;
      font-size: var(--body);
    }
  `,
})
export class RunsComponent {
  readonly before = input<string | undefined>(undefined);
  protected readonly store = new RunsStore(inject(API));
  protected readonly adding = signal(false);
  protected readonly ticked = signal<Ticked>({});
  protected readonly frequencies = frequencyNames;
  protected readonly cycles = Object.entries(frequencyNames);
  protected readonly money = money;
  protected readonly standing = standingOf;
  protected readonly changed = changedSaid;
  readonly #router = inject(Router);
  readonly #year = new Date().getFullYear();

  constructor() {
    effect(() => {
      const before = this.before();
      untracked(() => void this.store.load(before));
    });
  }

  protected async calculate(event: Event): Promise<void> {
    event.preventDefault();
    const fields = new FormData(event.target as HTMLFormElement);
    const typed = (name: string) => String(fields.get(name) ?? '');
    const now = this.store.state();
    const leaveOut = now.kind === 'ready' ? leaveOutOf(now.cannot, this.ticked()) : [];
    const made = await this.store.calculate({
      ...(leaveOut.length && { leaveOut }),
      frequency: typed('frequency'),
      from: typed('from'),
      payDate: typed('payDate'),
      anniversaryDayInPeriod: fields.has('anniversary'),
    });
    if (made) await this.#router.navigate(['/pay-run'], { queryParams: { id: made } });
  }

  protected said(reason: string, people: Runs['people']): string {
    return reasonSaid(reason, people, this.#year);
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
