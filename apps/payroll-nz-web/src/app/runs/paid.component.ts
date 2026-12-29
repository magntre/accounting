import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API } from '../services.ts';
import { PaidStore } from './paid-state.ts';
import { datesOf, holidayAnswers, leaveNames, offWithoutLeave, payKinds, startOf, summaryOf, type Fields } from './paid.ts';
import { money } from './runs.ts';

const read = (form: HTMLFormElement) => Object.fromEntries(new FormData(form)) as Fields;

@Component({
  selector: 'app-paid',
  imports: [NgTemplateOutlet, NoticeComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Paid another way">
      @let now = store.state();
      @if (now.kind === 'failed') {
        @if (now.problem) {
          <app-notice wrong>{{ now.problem }}</app-notice>
        }
        <app-notice wrong>
          This could not be loaded. It may be that another run has paid this period since.
          @if (now.reference) {
            Reference: {{ now.reference }}
          }
        </app-notice>
        <p><a routerLink="/pay-run" [queryParams]="{ id: run() }">Back to the pay run</a></p>
        <button type="button" (click)="store.reload()">Try again</button>
      } @else if (now.kind === 'ready') {
        @let shown = now.view;
        @let was = filled();
        <p><a routerLink="/pay-run" [queryParams]="{ id: run() }">Back to the pay run</a></p>
        <p><strong>{{ shown.name }}</strong> ({{ shown.role }}), {{ day(shown.from) }} to {{ day(shown.to) }}.</p>
        <p>Put here what they were already paid for this period, so that later holiday and leave pay counts it.
          It is a record only: it pays nothing, books nothing and files nothing with Inland Revenue.
          @if (shown.current?.record) {
            Saving replaces what is on record; the old figures are kept.
          }
        </p>
        @for (form of [start()]; track form.key) {
          <form (submit)="save($event)" (input)="typedIn($event)">
            <label>
              Day it was paid
              <input name="paidOn" type="date" required [min]="shown.from" [max]="shown.today" [value]="was['paidOn'] ?? ''">
            </label>
            <fieldset>
              <legend>Pay before tax</legend>
              @for (at of rows(); track at) {
                <div class="line">
                  <label>
                    What for
                    <select [name]="'kind' + at">
                      <option value="">Choose</option>
                      @for (kind of kinds; track kind[0]) {
                        <option [value]="kind[0]" [selected]="was['kind' + at] === kind[0]">{{ kind[1] }}</option>
                      }
                    </select>
                  </label>
                  <label>
                    Amount, $
                    <input [name]="'amount' + at" inputmode="decimal" autocomplete="off" [value]="was['amount' + at] ?? ''">
                  </label>
                  @if (typed()['kind' + at] === 'time-worked') {
                    <label class="check">
                      <input type="checkbox" [name]="'unusual' + at" [checked]="was['unusual' + at] === 'on'">
                      This was not a usual part of their pay, for example one extra shift paid on its own
                    </label>
                  } @else if (typed()['kind' + at] === 'other-pay') {
                    <label>
                      Did their employment agreement require it?
                      <select [name]="'agreed' + at">
                        <option value="">Choose</option>
                        <option value="yes" [selected]="was['agreed' + at] === 'yes'">Yes, such as a night allowance written into it</option>
                        <option value="no" [selected]="was['agreed' + at] === 'no'">No, such as a gift you chose to give</option>
                      </select>
                    </label>
                    <label>
                      Is it a usual part of their pay?
                      <select [name]="'usual' + at">
                        <option value="">Choose</option>
                        <option value="yes" [selected]="was['usual' + at] === 'yes'">Yes, such as commission paid every week</option>
                        <option value="no" [selected]="was['usual' + at] === 'no'">No, such as a one-off Christmas bonus</option>
                      </select>
                    </label>
                  }
                </div>
              }
              <p><button type="button" (click)="more.update(add)">Add another amount</button></p>
            </fieldset>
            <fieldset>
              <legend>Days worked and leave</legend>
              <p class="muted">The hours and leave already entered for these days are filled in. Change anything that is not as it was paid, and add any other day they worked or had leave.</p>
              @for (date of listed(); track date) {
                <ng-container *ngTemplateOutlet="dayRow; context: { $implicit: date }" />
              }
              <details [attr.open]="listed().length ? null : ''">
                <summary>Other days of the period</summary>
                @for (date of others(); track date) {
                  <ng-container *ngTemplateOutlet="dayRow; context: { $implicit: date }" />
                }
              </details>
            </fieldset>
            <ng-template #dayRow let-date>
              <fieldset class="line">
                <legend>{{ day(date) }}@if (entered(date); as said) { <span class="muted">{{ said }} entered</span> }</legend>
                <label>
                  Hours worked
                  <input [name]="'worked ' + date" inputmode="decimal" autocomplete="off" [value]="filled()['worked ' + date] ?? ''">
                </label>
                <label>
                  Hours of paid leave
                  <input [name]="'paid-leave ' + date" inputmode="decimal" autocomplete="off" [value]="filled()['paid-leave ' + date] ?? ''">
                </label>
                <label>
                  Leave taken
                  <select [name]="'leave ' + date">
                    <option value="">None</option>
                    @for (kind of leaveKinds; track kind[0]) {
                      <option [value]="kind[0]" [selected]="filled()['leave ' + date] === kind[0]">{{ kind[1] }}</option>
                    }
                  </select>
                </label>
              </fieldset>
            </ng-template>
            @if (shown.holidays.length) {
              <fieldset>
                <legend>Public holidays</legend>
                <p class="muted">A holiday that falls on a weekend can be listed both on that day and on the weekday it moves to. Say for each day whether they worked it.</p>
                @for (date of shown.holidays; track date) {
                  <label>
                    {{ day(date) }}
                    <select [name]="'holiday ' + date">
                      <option value="">Choose</option>
                      @for (answer of answers; track answer[0]) {
                        <option [value]="answer[0]" [selected]="was['holiday ' + date] === answer[0]">{{ answer[1] }}</option>
                      }
                    </select>
                  </label>
                  @if (unpaid().holidays.includes(date)) {
                    <ng-container *ngTemplateOutlet="paidNote; context: { $implicit: date }" />
                  }
                }
              </fieldset>
            }
            <ng-template #paidNote let-date>
              <p>If they were paid for this day, enter its hours as paid leave on {{ day(date) }} above.</p>
            </ng-template>
            <fieldset>
              <legend>Was your regional anniversary day in this period?</legend>
              <label class="check">
                <input type="radio" name="anniversaryFell" value="no" [checked]="was['anniversaryFell'] === 'no'">
                No
              </label>
              <label class="check">
                <input type="radio" name="anniversaryFell" value="yes" [checked]="was['anniversaryFell'] === 'yes'">
                Yes
              </label>
              @if (typed()['anniversaryFell'] === 'yes') {
                <label>
                  The date
                  <input name="anniversaryDate" type="date" [min]="shown.from" [max]="shown.to" [value]="was['anniversaryDate'] ?? ''">
                </label>
                <label>
                  What happened that day
                  <select name="anniversaryAnswer">
                    <option value="">Choose</option>
                    @for (answer of answers; track answer[0]) {
                      <option [value]="answer[0]" [selected]="was['anniversaryAnswer'] === answer[0]">{{ answer[1] }}</option>
                    }
                  </select>
                </label>
                @if (unpaid().anniversary; as date) {
                  <ng-container *ngTemplateOutlet="paidNote; context: { $implicit: date }" />
                }
              }
            </fieldset>
            @let sum = summary();
            <p role="status">You are recording <strong>{{ money(sum.paid) }}</strong> paid for work or leave before tax, over <strong>{{ sum.days }}</strong> {{ sum.days === 1 ? 'day' : 'days' }} worked or on paid leave.
              @if (sum.apart.minor !== '0') {
                And {{ money(sum.apart) }} of reimbursement or superannuation.
              }
              @if (sum.unread) {
                <strong>An amount above is not in this total: it cannot be read, or what it is for is not chosen.</strong>
              }
              Saving books nothing and files nothing with Inland Revenue.</p>
            @if (now.problem) {
              <app-notice wrong>{{ now.problem }}</app-notice>
            }
            <p><button class="go" type="submit" [disabled]="now.busy">Save the record</button></p>
          </form>
        }
        @if (shown.current?.record) {
          <h2>Recorded by mistake?</h2>
          <p>If nothing was paid elsewhere for this period, take the record back. The period is then unknown again, and a correction of the run can pay them here.</p>
          <p><button type="button" [disabled]="now.busy" (click)="takeBack()">Take the record back</button></p>
        }
      } @else {
        <p class="muted" role="status">Loading…</p>
      }
    </app-page>
  `,
  styles: `
    form,
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    fieldset {
      border: 0;
      margin: 0;
      padding: 0;
    }
    .line {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: var(--s3);
      display: flex;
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
    input[type='date'] {
      width: auto;
    }
    legend span {
      margin-inline-start: var(--s2);
    }
  `,
})
export class PaidComponent {
  readonly run = input('');
  readonly employment = input('');
  protected readonly store = new PaidStore(inject(API));
  protected readonly kinds = payKinds;
  protected readonly leaveKinds = leaveNames;
  protected readonly answers = holidayAnswers;
  protected readonly money = money;
  protected readonly more = signal(0);
  protected readonly add = (count: number) => count + 1;
  readonly #view = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? now.view : undefined;
  });
  protected readonly start = computed(
    () => {
      const view = this.#view();
      return view ? startOf(view) : { key: '', fields: {} as Fields };
    },
    { equal: (a, b) => a.key === b.key },
  );
  protected readonly filled = computed(() => this.start().fields);
  protected readonly typed = linkedSignal(() => this.filled());
  protected readonly dates = computed(() => {
    const view = this.#view();
    return view ? datesOf(view.from, view.to) : [];
  });
  protected readonly rows = computed(() => Array.from({ length: Math.max(1, this.#view()?.current?.record?.lines.length ?? 0) + this.more() }, (_, at) => at));
  protected readonly listed = computed(() => {
    const view = this.#view();
    const filled = this.filled();
    return this.dates().filter(
      (date) => view?.holidays.includes(date) || view?.onRecord.some((one) => one.date === date) || filled[`worked ${date}`] || filled[`paid-leave ${date}`] || filled[`leave ${date}`],
    );
  });
  protected readonly others = computed(() => this.dates().filter((date) => !this.listed().includes(date)));
  protected readonly summary = computed(() => {
    const view = this.#view();
    return view ? summaryOf(view, this.typed(), this.rows().length) : { paid: { minor: '0' }, apart: { minor: '0' }, days: 0, unread: false };
  });
  protected readonly unpaid = computed(() => {
    const view = this.#view();
    return view ? offWithoutLeave(view, this.typed()) : { holidays: [], anniversary: undefined };
  });
  readonly #router = inject(Router);
  readonly #year = new Date().getFullYear();

  constructor() {
    effect(() => {
      const run = this.run();
      const employment = this.employment();
      untracked(() => {
        this.more.set(0);
        void this.store.open(run, employment);
      });
    });
  }

  protected entered(date: string): string {
    return (this.#view()?.onRecord ?? []).filter((one) => one.date === date).map((one) => one.kind).join(' and ');
  }

  protected typedIn(event: Event): void {
    this.typed.set(read(event.currentTarget as HTMLFormElement));
    this.store.changed();
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const fields = read(event.target as HTMLFormElement);
    if (await this.store.record(fields, this.rows().length, (date) => this.day(date))) {
      await this.#back();
    }
  }

  protected async takeBack(): Promise<void> {
    if (await this.store.takeBack()) await this.#back();
  }

  #back() {
    return this.#router.navigate(['/pay-run'], { queryParams: { id: this.run() } });
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
