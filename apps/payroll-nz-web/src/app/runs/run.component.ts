import { Component, effect, inject, input, untracked, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { LeaveOutComponent } from './leave-out.component.ts';
import { RunStore } from './runs-state.ts';
import { belowMinimum, bringUpToDate, changedSaid, changeSaid, money, settlingSaid, answersToGive, markedPaidSaid, keptSaid, keptOnSlip, paidWithoutOvertime, standingOf, worked, reasonSaid, correctionNote, marksOn, paidSaid, filedSaid, toPayElsewhere, unworkedSaid, saidNotPaidApart, pastLastDaySaid, bornChangedSaid, type MarkKind, type Elsewhere, type OverpaymentAnswer, type Run, type Runs, type Ticked } from './runs.ts';

@Component({
  selector: 'app-run',
  imports: [LeaveOutComponent, NoticeComponent, RouterLink],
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
        @if (run.approvedBy !== null) {
          @for (mark of marks(now.view); track mark.kind) {
            @if (mark.on !== null) {
              <p class="mark">{{ mark.label }} {{ day(mark.on) }}. <button type="button" [disabled]="now.busy" (click)="store.mark(mark.kind, null)">Take back</button></p>
            } @else {
              <form class="mark" (submit)="record($event, mark.kind, on.value)">
                <label>{{ mark.label }} <input #on type="date" required [max]="now.view.today"></label>
                <button type="submit" [disabled]="now.busy">Record</button>
              </form>
            }
          }
        }
        @if (now.view.idInUse) {
          <app-notice wrong>
            Accounting already has an entry for this pay run that is not the same as this one. The run was probably lost here when a backup was restored.
            This one is not booked. Ask the person who runs the server to sort it out: the payroll guide for operators says how, under “Beside accounting”.
          </app-notice>
        }
        @for (person of now.view.afterLastDay; track person.employmentId) {
          <app-notice wrong>{{ paidPastLastDay(person, run) }}</app-notice>
        }
        @for (person of now.view.bornChanged; track person.employmentId) {
          <app-notice wrong>{{ bornSince(person, run) }}</app-notice>
        }
        @if (now.view.notYetBooked) {
          <p>Accounting has this run, but it is not in the books yet. Its Summary says if somebody must act.</p>
        }
        @if (run.changed.length) {
          @if (note(run) === 'calculate') {
            <app-notice wrong>{{ changed(run.changed) }} {{ bringUpToDate(run.approvedBy !== null) }}</app-notice>
          } @else if (note(run) === 'in_hand') {
            <p>{{ changed(run.changed) }} A correction is waiting: <a routerLink="/pay-run" [queryParams]="{ id: run.correction }">open it</a>.</p>
          } @else {
            <app-notice wrong>{{ changed(run.changed) }} A correction is waiting: <a routerLink="/pay-run" [queryParams]="{ id: run.correction }">open it</a>.</app-notice>
          }
        }
        @if (run.leftOut.length) {
          <h2>Not in this run</h2>
          @for (person of run.leftOut; track person.employmentId) {
            <div>
              <p><strong>{{ person.name }}</strong> ({{ person.role }}). {{ said(person.reason, now.view.people) }}
                @if (person.takenBack) {
                  <strong>{{ run.approvedBy ? 'To pay them here, correct this run.' : 'Calculate this again before approving it.' }}</strong>
                } @else if (person.recorded) {
                  What they were paid for this period is on record. If you have not yet, file their pay with Inland Revenue another way.
                } @else if (!person.paidElsewhere) {
                  <strong>Pay them another way.</strong>
                } @else {
                  If you have not yet, file their pay with Inland Revenue another way.
                }
                @if (person.note) {
                  <br><span class="muted">Note: {{ person.note }}</span>
                }
              </p>
              @if (run.approvedBy !== null && !run.replaced && now.view.mayRecord) {
                <p><a routerLink="/paid-elsewhere" [queryParams]="{ run: run.id, employment: person.employmentId }">
                  {{ person.recorded ? 'See or change what is on record for' : 'Record what was paid to' }} {{ person.name }} ({{ person.role }})</a></p>
              }
              @if (run.mayApprove) {
                <label class="check">
                  <input type="checkbox" [checked]="confirmed().includes(person.employmentId)" (change)="confirm(person.employmentId)">
                  <span>I know {{ person.name }} ({{ person.role }}) is not paid by this run</span>
                </label>
              }
            </div>
          }
          <p>This run holds no pay for them. They are not in what it books or what it gives you to file with Inland Revenue for this pay date.
            @if (toPayElsewhere(run.leftOut)) {
              File their pay with Inland Revenue another way.
            }
          </p>
        }
        @if (!run.approvedBy) {
          @for (person of now.view.takenIn; track person.employmentId) {
            <fieldset>
              <legend>Was {{ person.name }} ({{ person.role }}) paid for {{ day(run.from) }} to {{ day(run.to) }} another way?</legend>
              <label class="check">
                <input type="radio" [name]="'elsewhere-' + person.employmentId" [checked]="elsewhere()[person.employmentId] === false" (change)="paidElsewhere(person.employmentId, false)">
                No: this run pays them
              </label>
              <label class="check">
                <input type="radio" [name]="'elsewhere-' + person.employmentId" [checked]="elsewhere()[person.employmentId] === true" (change)="paidElsewhere(person.employmentId, true)">
                Yes: leave them out of this run
              </label>
              @if (elsewhere()[person.employmentId]) {
                <p>Choose “Calculate again”. The correction then leaves them out.</p>
              }
            </fieldset>
          }
        }
        @let apart = saidNotPaidApart(now.view.withoutHours, now.view.unworked);
        @if (apart.length) {
          <p>No hours, so not paid:
            @for (person of apart; track person.employmentId) {
              {{ person.name }} ({{ person.role }}){{ $last ? '.' : ', ' }}
            }
          </p>
        }
        @if (now.view.unworked.length) {
          <h2>No hours entered</h2>
          <p>Check these against what happened. If someone did work, enter the hours under <a routerLink="/">Hours</a> and choose “Calculate again”.</p>
          @for (person of now.view.unworked; track person.employmentId) {
            @let said = unworkedSaid(person, run, dayOf, now.view.withoutHours);
            <div>
              <p><strong>{{ person.name }}</strong> ({{ person.role }}). {{ said.found }}</p>
              @if (run.mayApprove) {
                <label class="check">
                  <input type="checkbox" [checked]="hoursConfirmed().includes(person.employmentId)" (change)="confirmHours(person.employmentId)">
                  <span>{{ said.tick }}</span>
                </label>
              }
            </div>
          }
        }
        @if (run.corrects !== null && run.approvedBy === null) {
          <p>This is a correction of <a routerLink="/pay-run" [queryParams]="{ id: run.corrects }">the approved run</a>. That run stands until you approve this one.</p>
        }
        @if (run.correction !== null && !run.changed.length) {
          <p>A <a routerLink="/pay-run" [queryParams]="{ id: run.correction }">correction of this run</a> is waiting. This run stands until that one is approved.</p>
        }
        @if (now.view.differences; as differences) {
          <h2>What differs from the run it corrects</h2>
          @for (person of now.view.overpaid; track person.employmentId) {
            @if (person.answer === 'neither') {
              <p>{{ person.name }} ({{ person.role }}): {{ kept(person.over) }} It counts in full until all of it is paid back.</p>
            }
          }
          @if (differences.length) {
            @if (paid(now.view, dayOf); as said) {
              <p>{{ said }}</p>
            }
            @if (filed(now.view, dayOf); as said) {
              <p>{{ said }}</p>
            }
            <div class="wide">
              <table class="rows">
                <thead>
                  <tr>
                    <th scope="col">Person</th>
                    <th scope="col" class="amount">Gross</th>
                    <th scope="col" class="amount">PAYE</th>
                    <th scope="col" class="amount">KiwiSaver</th>
                    <th scope="col" class="amount">Other deductions</th>
                    <th scope="col" class="amount">Net</th>
                  </tr>
                </thead>
                <tbody>
                  @for (person of differences; track person.employmentId) {
                    <tr>
                      <th scope="row">{{ person.name }} <span class="muted">{{ person.role }}</span></th>
                      <td class="amount">{{ difference(person.gross) }}</td>
                      <td class="amount">{{ difference(person.paye) }}</td>
                      <td class="amount">{{ difference(person.kiwisaver) }}</td>
                      <td class="amount">{{ difference(person.other) }}</td>
                      <td class="amount">{{ difference(person.net) }}</td>
                    </tr>
                    @if (settling(person.name, person.net, run.approvedBy === null, answerFor(now.view, person.employmentId)); as said) {
                      <tr>
                        <td colspan="6">
                          <div class="said">
                            {{ said }}
                            @if (run.mayApprove && asked(now.view, person.employmentId)) {
                              <fieldset>
                                <legend>What has happened to this money?</legend>
                                @for (choice of choices(person.name, now.view); track choice.answer) {
                                  <label class="check">
                                    <input type="radio" [name]="'overpaid-' + person.employmentId" [value]="choice.answer"
                                      [checked]="answered()[person.employmentId] === choice.answer"
                                      (change)="answer(person.employmentId, choice.answer)">
                                    {{ choice.label }}
                                  </label>
                                }
                                @if (markedPaid(now.view, dayOf); as date) {
                                  <p>{{ date }} <a routerLink="/pay-run" [queryParams]="{ id: run.corrects }">That run</a></p>
                                }
                                <p class="muted">With “Neither” it still counts in full for tax until all of it is paid back.</p>
                              </fieldset>
                            }
                          </div>
                        </td>
                      </tr>
                    }
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <p>Nobody’s pay differs from that run.</p>
          }
        }
        @if (now.cannot.length) {
          <app-leave-out [cannot]="now.cannot" [people]="now.view.people" [from]="run.from" [(ticked)]="ticked" />
          <p class="muted">Then choose “Calculate again” or the correction once more.</p>
        }
        <p class="actions">
          @if (run.mayApprove) {
            <button class="go" type="button" [disabled]="now.busy" (click)="store.approve(answered(), confirmed(), elsewhere(), hoursConfirmed())">Approve this run</button>
          }
          @if (!run.replaced && run.approvedBy === null) {
            <button type="button" [disabled]="now.busy" (click)="calculateAgain()">Calculate again</button>
          }
          @if (!run.replaced && run.approvedBy !== null && run.correction === null) {
            <button type="button" [disabled]="now.busy" (click)="ask.showModal()">Calculate a correction</button>
          }
          @if (run.corrects !== null && run.approvedBy === null) {
            <button type="button" [disabled]="now.busy" (click)="throwAway(run.corrects)">Throw this correction away</button>
          }
          <button type="button" (click)="print()">Print payslips</button>
        </p>
        <dialog #ask aria-labelledby="ask">
          <p id="ask">Make a correction of this approved run? The approved run stands until you approve the correction.</p>
          <form method="dialog" class="actions">
            <button class="go" (click)="calculateAgain()">Make the correction</button>
            <button autofocus>Cancel</button>
          </form>
        </dialog>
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
          @for (person of now.view.overpaid; track person.employmentId) {
            @if (person.answer === 'neither' && person.employmentId === pay.employmentId) {
              <p>{{ keptOnSlip(person.over) }}</p>
            }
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
    .wide {
      overflow-x: auto;
    }
    .said {
      position: sticky;
      left: 0;
      max-width: calc(100vw - 5rem);
    }
    dialog {
      border: 1px solid var(--line);
      border-radius: var(--radius-sheet);
      max-width: 26rem;
      padding: var(--s4);
    }
    dialog p {
      margin-top: 0;
    }
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
      border: 0;
      margin: var(--s2) 0 0;
      padding: 0;
    }
    fieldset p {
      margin: 0;
    }
    .mark {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
      margin: 0;
    }
    form.mark {
      align-items: flex-end;
    }
    .mark label {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--s1);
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
  protected readonly toPayElsewhere = toPayElsewhere;
  protected readonly hours = worked;
  protected readonly standing = standingOf;
  protected readonly changed = changedSaid;
  protected readonly bringUpToDate = bringUpToDate;
  protected readonly note = correctionNote;
  protected readonly difference = changeSaid;
  protected readonly settling = settlingSaid;
  protected readonly choices = answersToGive;
  protected readonly markedPaid = markedPaidSaid;
  protected readonly kept = keptSaid;
  protected readonly keptOnSlip = keptOnSlip;
  protected readonly marks = marksOn;
  protected readonly paid = paidSaid;
  protected readonly filed = filedSaid;
  protected readonly dayOf = (date: string) => this.day(date);
  protected readonly answered = signal<Readonly<Record<string, OverpaymentAnswer>>>({});
  protected readonly ticked = signal<Ticked>({});
  protected readonly elsewhere = signal<Elsewhere>({});
  protected readonly confirmed = signal<readonly string[]>([]);
  protected readonly hoursConfirmed = signal<readonly string[]>([]);
  protected readonly unworkedSaid = unworkedSaid;
  protected readonly saidNotPaidApart = saidNotPaidApart;
  readonly #router = inject(Router);
  readonly #year = new Date().getFullYear();

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.answered.set({});
        this.ticked.set({});
        this.elsewhere.set({});
        this.confirmed.set([]);
        this.hoursConfirmed.set([]);
        void this.store.load(id);
      });
    });
  }

  protected answer(employmentId: string, answer: OverpaymentAnswer): void {
    this.answered.update((all) => ({ ...all, [employmentId]: answer }));
  }

  protected paidElsewhere(employmentId: string, paid: boolean): void {
    this.elsewhere.update((all) => ({ ...all, [employmentId]: paid }));
  }

  protected confirm(employmentId: string): void {
    this.confirmed.update((all) => (all.includes(employmentId) ? all.filter((one) => one !== employmentId) : [...all, employmentId]));
  }

  protected confirmHours(employmentId: string): void {
    this.hoursConfirmed.update((all) => (all.includes(employmentId) ? all.filter((one) => one !== employmentId) : [...all, employmentId]));
  }

  protected paidPastLastDay(person: Run['afterLastDay'][number], run: Run['run']): string {
    return pastLastDaySaid(person, run, this.dayOf);
  }

  protected bornSince(person: Run['bornChanged'][number], run: Run['run']): string {
    return bornChangedSaid(person, run);
  }

  protected answerFor({ overpaid }: Run, employmentId: string) {
    return overpaid.find((one) => one.employmentId === employmentId)?.answer ?? null;
  }

  protected asked({ overpaid }: Run, employmentId: string): boolean {
    return overpaid.some((one) => one.employmentId === employmentId && one.answer === null);
  }

  protected record(event: Event, kind: MarkKind, on: string): void {
    event.preventDefault();
    if (on) void this.store.mark(kind, on);
  }

  protected async calculateAgain(): Promise<void> {
    const made = await this.store.calculateAgain(this.ticked(), this.elsewhere());
    if (made) await this.#router.navigate(['/pay-run'], { queryParams: { id: made } });
  }

  protected async throwAway(corrected: string): Promise<void> {
    if (await this.store.throwAway()) await this.#router.navigate(['/pay-run'], { queryParams: { id: corrected } });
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
