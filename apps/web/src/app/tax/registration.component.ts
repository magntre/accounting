import { afterNextRender, Component, ElementRef, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import type { Asked } from './registration-api.ts';
import { RegistrationStore } from './registration-state.ts';
import { askedOf, frequencies, historyWords, monthNames, periodWords, unpaidWords } from './registration-texts.ts';

@Component({
  selector: 'app-tax-registration',
  imports: [NoticeComponent, PageComponent, RouterLink],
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
              <p>{{ history(setting) }}</p>
            }
            <p class="muted">A change of how often you file is recorded by the person running the server.</p>
            <p>The accounts that hold GST are chosen on <a routerLink="/settings/chart">Chart of accounts</a>, under Accounts the books need.</p>
          } @else {
            @if (now.declined) {
              <p class="now">Recorded: the business is not registered for GST.</p>
            } @else {
              <p>Say whether the business is registered for GST. Books of a registered business kept without it leave GST out of every return.</p>
            }
            @if (session.may('tax.registration.record')) {
              @if (step.kind === 'choosing') {
                <p class="actions">
                  <button type="button" class="go" (click)="fill()">Register for GST…</button>
                  @if (!now.declined && session.may('tax.registration.decline')) {
                    <button type="button" [disabled]="store.busy()" (click)="store.decline()">Not registered for GST</button>
                  }
                </p>
              } @else if (step.kind === 'filling') {
                <form novalidate (submit)="check($event)" aria-label="Register for GST">
                  <h2 tabindex="-1">Register for GST</h2>
                  <label>Registered from <input name="from" type="date" [value]="step.asked?.from ?? ''" /></label>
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
                    <app-notice wrong>{{ store.problem() }}</app-notice>
                  }
                  <p class="actions">
                    <button type="submit" class="go">Continue</button>
                    <button type="button" (click)="store.forget()">Cancel</button>
                  </p>
                </form>
              } @else {
                <section aria-labelledby="confirm">
                  <h2 id="confirm">Register for GST from {{ day(step.asked.from) }}?</h2>
                  <p>Returns {{ period(step.asked.filingMonths, step.asked.cycleEndMonth) }}, on the payments basis.</p>
                  <p>Once saved this cannot be taken back. A later change can be added, but this start stays.</p>
                  <p class="actions">
                    <button type="button" class="cancel" (click)="back(step.asked)">Cancel</button>
                    <button type="button" class="go" [disabled]="store.busy()" (click)="store.register()">Register</button>
                  </p>
                </section>
              }
              @if (step.kind !== 'filling' && store.problem()) {
                <app-notice wrong>{{ store.problem() }}</app-notice>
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
  protected readonly unpaid = unpaidWords;

  constructor() {
    void this.store.load();
  }

  protected day(date: string): string {
    return formatDay(date, Number(this.session.today().slice(0, 4)));
  }

  protected history(setting: Parameters<typeof historyWords>[0]): string {
    return historyWords(setting, Number(this.session.today().slice(0, 4)));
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
