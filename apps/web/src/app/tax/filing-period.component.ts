import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, signal } from '@angular/core';
import { ANNOUNCER } from '../../../../../libs/web/src/announcer.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import type { ChangeAsked, Shown } from './registration-api.ts';
import type { RegistrationStore } from './registration-state.ts';
import { changeOf, frequencies, monthNames, movedWords, newStart, nextWords, periodWords } from './registration-texts.ts';

@Component({
  selector: 'app-filing-period',
  imports: [ChartLinkComponent, NoticeComponent],
  template: `
    @let step = store().step();
    @let change = now().change!;
    @if (step.kind === 'changing') {
      <form novalidate (submit)="check($event)" aria-label="How often you file">
        <h2 tabindex="-1">Change how often you file</h2>
        <p class="muted">Ask Inland Revenue first. This only records here what they confirmed.</p>
        <label>
          How often you file
          <select #often name="filingMonths" (change)="chosen.set(often.value)">
            <option value="">Choose one</option>
            @for (each of frequencies; track each.months) {
              <option [value]="each.months" [selected]="each.months === step.asked?.filingMonths">{{ each.label }}</option>
            }
          </select>
        </label>
        <p class="muted">Every six months is for sales up to $500,000 a year, or a seasonal business. Over $24 million a year, it has to be every month.</p>
        @if (chosen() !== '1') {
          <label>
            A month a period ends in
            <select name="cycleEndMonth">
              <option value="">Choose one</option>
              @for (name of months; track name; let at = $index) {
                <option [value]="at + 1" [selected]="'' + (at + 1) === step.asked?.cycleEndMonth">{{ name }}</option>
              }
            </select>
          </label>
        }
        <label>
          The new periods start
          <select #start name="after" (change)="after.set(start.value)">
            @for (end of change.ends; track end) {
              <option [value]="end" [selected]="end === after()">After the period ending {{ day(end) }}</option>
            }
            @if (change.fromRegistration) {
              <option value="registration" [selected]="after() === 'registration'">From the day you registered, {{ day(now().history[0]!.from) }}</option>
            }
          </select>
        </label>
        @if (change.fromRegistration) {
          <p class="muted">Inland Revenue changes your periods from the day you registered only if you asked within 35 days after the month you registered in (by 20 January if that was November).</p>
        }
        <label class="check"><input name="confirmed" type="checkbox" [checked]="step.asked?.confirmed" /> Inland Revenue has confirmed this change.</label>
        @if (store().problem()) {
          <app-notice wrong>{{ store().problem() }} <app-chart-link [said]="store().problem()" /></app-notice>
        }
        <p class="actions">
          <button type="submit" class="go" [disabled]="store().busy()">Continue</button>
          <button type="button" (click)="leave()">Cancel</button>
        </p>
      </form>
    } @else if (step.kind === 'confirming-change') {
      @let next = words(step.next, step.asked);
      <section aria-labelledby="confirm-change">
        <h2 id="confirm-change">File {{ period(step.asked.filingMonths, step.asked.cycleEndMonth) }}, from {{ day(starts()) }}?</h2>
        @if (step.asked.after === 'registration') {
          @if (moved()) {
            <p>{{ moved() }}</p>
          }
        } @else {
          <p>Periods up to {{ day(step.asked.after) }} stay as they are.</p>
        }
        <p>{{ next.periods }}</p>
        <p>{{ next.due }}</p>
        <p>If you pay provisional tax, the dates you pay it may change.</p>
        <p class="actions">
          <button type="button" class="cancel" (click)="again(step.asked)">Cancel</button>
          <button type="button" class="go" [disabled]="store().busy()" (click)="record()">Record</button>
        </p>
      </section>
    } @else if (step.kind === 'taking-back-change') {
      <section aria-labelledby="take-back-change">
        <h2 id="take-back-change">Take back the change from {{ day(step.from) }}?</h2>
        <p>You then file from that day as you did before it.</p>
        <p class="actions">
          <button type="button" class="cancel" (click)="leave()">Cancel</button>
          <button type="button" class="go" [disabled]="store().busy()" (click)="takeBack()">Take back</button>
        </p>
      </section>
    } @else if (step.kind === 'choosing') {
      <p class="actions">
        <button type="button" class="change" (click)="fill()">Change how often you file…</button>
        @if (change.last) {
          <button type="button" (click)="askTakeBack(change.last)">Take back the change from {{ day(change.last) }}…</button>
        }
      </p>
      @if (store().problem()) {
        <app-notice wrong>{{ store().problem() }} <app-chart-link [said]="store().problem()" /></app-notice>
      }
    }
  `,
  styles: `
    form,
    section {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      max-width: 34rem;
    }
    p,
    h2 {
      margin: 0;
    }
    h2 {
      font-size: var(--body);
      font-weight: var(--strong);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
  `,
})
export class FilingPeriodComponent {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #announcer = inject(ANNOUNCER);
  readonly store = input.required<RegistrationStore>();
  readonly now = input.required<Shown>();
  protected readonly frequencies = frequencies;
  protected readonly months = monthNames;
  protected readonly period = periodWords;
  protected readonly words = nextWords;
  protected readonly chosen = signal('');
  protected readonly after = signal('');
  protected readonly starts = computed(() => newStart(this.after(), this.now().history));
  protected readonly moved = computed(() => movedWords(this.now().change?.fromRegistration?.booked ?? 0));

  protected day(date: string): string {
    return formatDay(date, 0);
  }

  protected fill(asked?: ChangeAsked): void {
    this.chosen.set(asked?.filingMonths ?? '');
    this.after.set(asked?.after ?? this.now().change!.usual);
    this.store().change(asked);
    this.#focus('form h2');
  }

  protected async record(): Promise<void> {
    if (await this.store().recordChange()) this.#announcer.say('Filing period change recorded.');
  }

  protected async takeBack(): Promise<void> {
    if (await this.store().takeBackChange()) this.#announcer.say('Filing period change taken back.');
  }

  protected again(asked: ChangeAsked): void {
    this.fill(asked);
  }

  protected async check(event: Event): Promise<void> {
    event.preventDefault();
    const asked = changeOf(new FormData(event.target as HTMLFormElement));
    if (typeof asked !== 'string') this.after.set(asked.after);
    if (await this.store().checkChange(asked)) this.#focus('.cancel');
  }

  protected askTakeBack(from: string): void {
    this.store().askTakeBackChange(from);
    this.#focus('.cancel');
  }

  protected leave(): void {
    this.store().forget();
    this.#focus('.change');
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
