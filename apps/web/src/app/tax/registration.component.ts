import { afterNextRender, Component, ElementRef, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { FilingPeriodComponent } from './filing-period.component.ts';
import type { Asked } from './registration-api.ts';
import { RegistrationStore } from './registration-state.ts';
import { askedOf, frequencies, historyWords, monthNames, periodWords, unpaidWords } from './registration-texts.ts';

@Component({
  selector: 'app-tax-registration',
  imports: [ChartLinkComponent, FilingPeriodComponent, NoticeComponent, PageComponent, RouterLink],
  template: `
    @let now = store.state();
    @let step = store.step();
    <app-page heading="GST">
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          <app-notice wrong>We could not read the GST registration.</app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          @if (now.history.length) {
            <p class="now">The business is registered for GST.</p>
            @for (setting of now.history; track setting.from) {
              <p>{{ words(setting) }}</p>
            }
            @if (now.change && session.may('tax.registration.record')) {
              <app-filing-period [store]="store" [now]="now" />
            }
            <p>The accounts that hold GST are chosen on <a routerLink="/settings/chart">Chart of accounts</a>, under Accounts the books need.</p>
            @if (now.takeBack && session.may('tax.registration.record') && (step.kind === 'choosing' || step.kind === 'taking-back')) {
              @if (step.kind === 'taking-back') {
                <section aria-labelledby="take-back">
                  <h2 id="take-back">Take back the GST registration from {{ day(now.history[0]!.from) }}?</h2>
                  <p>The books are then as before you registered, and you can register again. Accounts in the chart stay.</p>
                  <p class="actions">
                    <button type="button" class="cancel" (click)="keep()">Cancel</button>
                    <button type="button" class="go" [disabled]="store.busy()" (click)="store.takeBack()">Take back</button>
                  </p>
                </section>
              } @else {
                <p class="muted">If this is wrong, you can take it back until GST is booked or a return is recorded.</p>
                <p><button type="button" class="take" (click)="askTakeBack()">Take back the registration…</button></p>
              }
            }
          } @else {
            @if (now.declined) {
              <p class="now">Recorded: the business is not registered for GST.</p>
            } @else {
              <p>If you are registered and do not say so here, GST is missing from every return.</p>
            }
            <p class="muted">This only records it here. Registering is done with Inland Revenue.</p>
            @if (session.may('tax.registration.record')) {
              @if (step.kind === 'choosing') {
                <p class="actions">
                  <button type="button" class="go register" (click)="fill()">Registered for GST…</button>
                  @if (!now.declined && session.may('tax.registration.decline')) {
                    <button type="button" [disabled]="store.busy()" (click)="store.decline()">Not registered for GST</button>
                  }
                </p>
              } @else if (step.kind === 'filling') {
                <form novalidate (submit)="check($event)" aria-label="Your GST registration">
                  <h2 tabindex="-1">Your GST registration</h2>
                  <label>Registered from <input name="from" type="date" aria-describedby="from-rule" [value]="step.asked?.from ?? ''" /></label>
                  <p class="muted" id="from-rule">Give the date your registration really started, even years ago: an invoice or bill dated before it takes no GST.</p>
                  <label>
                    How often you file
                    <select #often name="filingMonths" (change)="chosen.set(often.value)">
                      <option value="">Choose one</option>
                      @for (each of frequencies; track each.months) {
                        <option [value]="each.months" [selected]="each.months === step.asked?.filingMonths">{{ each.label }}</option>
                      }
                    </select>
                  </label>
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
                  <p class="muted">GST counts when money is paid (the payments basis). This version handles no other basis.</p>
                  <p class="muted">{{ unpaid(now.unpaidAccount) }}</p>
                  <p class="muted">The account that holds GST is chosen in the same place.</p>
                  <p><a routerLink="/settings/chart">Open the chart</a></p>
                  @if (store.problem()) {
                    <app-notice wrong>{{ store.problem() }} <app-chart-link [said]="store.problem()" /></app-notice>
                  }
                  <p class="actions">
                    <button type="submit" class="go">Continue</button>
                    <button type="button" (click)="leave()">Cancel</button>
                  </p>
                </form>
              } @else if (step.kind === 'confirming') {
                <section aria-labelledby="confirm">
                  <h2 id="confirm">Record that you are registered for GST from {{ day(step.asked.from) }}?</h2>
                  <p>Returns {{ period(step.asked.filingMonths, step.asked.cycleEndMonth) }}, on the payments basis.</p>
                  <p>You can take this back until GST is booked or a return is recorded. After that this start stays. You can change how often you file.</p>
                  <p>What is already in the books carries no GST and stays so. Take a coded bank line back and code it again to count its GST.</p>
                  <p class="actions">
                    <button type="button" class="cancel" (click)="back(step.asked)">Cancel</button>
                    <button type="button" class="go" [disabled]="store.busy()" (click)="store.register()">Record</button>
                  </p>
                </section>
              }
              @if (step.kind !== 'filling' && store.problem()) {
                <app-notice wrong>{{ store.problem() }} <app-chart-link [said]="store.problem()" /></app-notice>
              }
            }
          }
        }
      }
    </app-page>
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
    .now {
      font-weight: var(--strong);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
  `,
})
export class TaxRegistrationComponent {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly session = journalSession();
  protected readonly store = new RegistrationStore(inject(API));
  protected readonly frequencies = frequencies;
  protected readonly chosen = signal('');
  protected readonly months = monthNames;
  protected readonly period = periodWords;
  protected readonly words = historyWords;
  protected readonly unpaid = unpaidWords;

  constructor() {
    void this.store.load();
  }

  protected day(date: string): string {
    return formatDay(date, 0);
  }

  protected askTakeBack(): void {
    this.store.askTakeBack();
    this.#focus('.cancel');
  }

  protected keep(): void {
    this.store.forget();
    this.#focus('.take');
  }

  protected leave(): void {
    this.store.forget();
    this.#focus('.register');
  }

  protected back(asked: Asked): void {
    this.fill(asked);
  }

  protected fill(asked?: Asked): void {
    this.chosen.set(asked?.filingMonths ?? '');
    this.store.fill(asked);
    this.#focus('form h2');
  }

  protected check(event: Event): void {
    event.preventDefault();
    if (this.store.check(askedOf(new FormData(event.target as HTMLFormElement)))) this.#focus('.cancel');
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
