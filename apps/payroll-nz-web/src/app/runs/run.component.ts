import { Component, effect, inject, input, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { RunStore } from './runs-state.ts';
import { belowMinimum, changedSaid, money, paidWithoutOvertime, standingOf, worked, reasonSaid, type Runs } from './runs.ts';

@Component({
  selector: 'app-run',
  imports: [NoticeComponent, RouterLink],
  host: { class: 'sheet' },
  template: `
    <h1 class="no-print" tabindex="-1">Pay run</h1>
    @let now = store.state();
    @if (now.kind === 'failed') {
      @if (now.problem) {
        <app-notice wrong>{{ now.problem }}</app-notice>
      }
      <app-notice wrong>
        The run could not be loaded.
        @if (now.reference) {
          Reference: {{ now.reference }}
        }
      </app-notice>
      <button type="button" (click)="store.reload()">Try again</button>
    } @else if (now.kind === 'ready') {
      @let run = now.view.run;
      @if (now.problem) {
        <app-notice wrong>
          {{ now.problem }}
          @for (reason of now.reasons; track $index) {
            <div>{{ said(reason, now.view.people) }}</div>
          }
        </app-notice>
      }
      <div class="no-print about">
        <p><a routerLink="/pay-runs">All pay runs</a></p>
        <p><strong>{{ day(run.from) }} to {{ day(run.to) }}</strong>, pay date {{ day(run.payDate) }}. {{ standing(run) }}.</p>
        <p class="muted">Calculated by {{ run.calculatedBy }}@if (run.approvedBy !== null) {, approved by {{ run.approvedBy }}}</p>
        @if (now.view.idInUse) {
          <app-notice wrong>
            Accounting already has an entry for this pay run that is not the same as this one. The run was probably lost here when a backup was restored.
            This one is not booked. Ask the person who runs the server to sort it out: the payroll guide for operators says how, under “Beside accounting”.
          </app-notice>
        }
        @if (run.changed.length) {
          <app-notice wrong>Changed after this run was calculated: {{ changed(run.changed) }}. Calculate it again to bring the pay up to date.</app-notice>
        }
        @if (now.view.withoutHours.length) {
          <p>No hours, so not paid:
            @for (person of now.view.withoutHours; track person.employmentId) {
              {{ person.name }} ({{ person.role }}){{ $last ? '.' : ', ' }}
            }
          </p>
        }
        @if (!run.replaced && run.approvedBy !== null) {
          <p class="muted">Calculating again replaces this approved run at once. It cannot be undone.</p>
        }
        <p class="actions">
          @if (run.mayApprove) {
            <button class="go" type="button" [disabled]="now.busy" (click)="store.approve()">Approve this run</button>
          }
          @if (!run.replaced) {
            <button type="button" [disabled]="now.busy" (click)="calculateAgain()">Calculate again and replace this run</button>
          }
          <button type="button" (click)="print()">Print payslips</button>
        </p>
      </div>
      @for (pay of now.view.pays; track pay.employmentId) {
        @let slip = pay.payslip;
        <section class="payslip">
          @if (now.view.employerName) {
            <p><strong>{{ now.view.employerName }}</strong></p>
          }
          <h2>{{ pay.name }} <span class="muted">{{ pay.role }}, {{ pay.employee }}</span></h2>
          <p>{{ day(slip.period.from) }} to {{ day(slip.period.to) }}, pay date {{ day(slip.payDate) }}</p>
          @if (run.approvedBy === null || run.replaced) {
            <p><strong>Not final: do not give this out. This run is {{ run.replaced ? 'replaced' : 'not approved' }}.</strong></p>
          }
          @for (notice of pay.notices; track $index) {
            <app-notice class="no-print">{{ below(notice) }}</app-notice>
          }
          @if (pay.withoutOvertime.length) {
            <app-notice class="no-print">{{ withoutOvertime(pay.withoutOvertime) }}</app-notice>
          }
          <table class="rows fit">
            <tbody>
              @for (line of slip.earnings; track $index) {
                <tr>
                  <th scope="row">{{ line.name }}
                    @if (line.minutes && line.rate) {
                      <span class="muted">{{ hours(line.minutes) }} at {{ money(line.rate) }} an hour</span>
                    }
                    @if (line.asAt) {
                      <span class="muted">worked out as at {{ day(line.asAt) }}</span>
                    }
                  </th>
                  <td class="amount">{{ money(line.amount) }}</td>
                </tr>
              }
              <tr>
                <th scope="row"><strong>Gross pay</strong></th>
                <td class="amount">{{ money(slip.gross) }}</td>
              </tr>
              @for (line of slip.deductions; track $index) {
                <tr>
                  <th scope="row">{{ line.name }}</th>
                  <td class="amount">−{{ money(line.amount) }}</td>
                </tr>
              }
              <tr>
                <th scope="row"><strong>Paid to you</strong></th>
                <td class="amount"><strong>{{ money(slip.net) }}</strong></td>
              </tr>
            </tbody>
          </table>
          @if (pay.alternativeHolidays.length) {
            <p>Alternative holiday earned:
              @for (date of pay.alternativeHolidays; track date) {
                {{ day(date) }}{{ $last ? '.' : ', ' }}
              }
            </p>
          }
          <p class="muted">The employer also pays KiwiSaver {{ money(slip.employer.kiwisaver) }}, of which tax {{ money(slip.employer.esct) }}.</p>
        </section>
      }
    } @else {
      <p class="muted" role="status">Loading…</p>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .about,
    .payslip {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
    .payslip {
      margin-top: var(--s6);
    }
    .payslip h2 {
      margin: 0;
    }
    .rows th {
      color: var(--ink);
      font-size: var(--body);
    }
    @media print {
      .payslip {
        margin: 0;
        break-inside: avoid;
      }
      .payslip ~ .payslip {
        break-before: page;
      }
    }
  `,
})
export class RunComponent {
  readonly id = input<string | undefined>(undefined);
  protected readonly store = new RunStore(inject(API));
  protected readonly money = money;
  protected readonly hours = worked;
  protected readonly standing = standingOf;
  protected readonly changed = changedSaid;
  readonly #router = inject(Router);
  readonly #year = new Date().getFullYear();

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.store.load(id));
    });
  }

  protected async calculateAgain(): Promise<void> {
    const made = await this.store.calculateAgain();
    if (made) await this.#router.navigate(['/pay-run'], { queryParams: { id: made } });
  }

  protected print(): void {
    window.print();
  }

  protected readonly below = belowMinimum;

  protected withoutOvertime(dates: readonly string[]): string {
    return paidWithoutOvertime(dates.map((date) => this.day(date)));
  }

  protected said(reason: string, people: Runs['people']): string {
    return reasonSaid(reason, people, this.#year);
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
