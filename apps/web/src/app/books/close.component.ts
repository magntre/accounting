import { afterNextRender, Component, ElementRef, inject, Injector, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { clock, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { journalSession } from '../journals/session.ts';
import { dayAsked, today } from '../reports/report-texts.ts';
import { API } from '../services.ts';
import { dayBefore } from '../tax/filing-view.ts';
import { CloseStore } from './close-state.ts';
import { changeWords, closedWords, closingWords, count, day, reopeningWords } from './close-texts.ts';
import { NoAuthenticatorComponent } from '../settings/no-authenticator.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-close-books',
  imports: [NoAuthenticatorComponent, NoticeComponent, PageComponent, RouterLink, SayDirective],
  template: `
    @let now = store.state();
    @let step = store.step();
    <app-page heading="Close the books">
      <p say class="muted">Close a finished period, such as one whose GST return is filed, so that it does not change by accident.</p>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          @if (store.said()) {
            <p appSay>{{ store.said() }}</p>
          }
          @if (store.problem()) {
            <app-notice wrong>{{ store.problem() }}</app-notice>
          }
          <app-notice wrong>We could not read what is closed.</app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          <p class="now">{{ closed(now.closedThrough) }}</p>
          @if (store.said()) {
            <p appSay>{{ store.said() }}</p>
          }
          @if (session.may('books.close')) {
            @if (step.kind === 'reopening') {
              <form novalidate (submit)="reopen($event, code)" aria-label="Reopen the books">
                <h2 tabindex="-1">Reopen the books</h2>
                <fieldset>
                  <legend>How far</legend>
                  <label class="check"><input type="radio" name="how" [checked]="!partly()" (change)="partly.set(false)" /> Open everything</label>
                  <label class="check"><input type="radio" name="how" [checked]="partly()" (change)="partly.set(true)" /> Stay closed through an earlier day</label>
                  @if (partly()) {
                    <label>Stay closed through <input #keptDay type="date" [max]="now.closedThrough ?? ''" [value]="kept()" (input)="kept.set(keptDay.value)" /></label>
                  }
                </fieldset>
                @if (now.closedThrough && (!partly() || (kept() && kept() < now.closedThrough))) {
                  <p>{{ reopening(now.closedThrough, partly() ? kept() : null) }}</p>
                }
                <label class="code">Code from your authenticator app <input #code inputmode="numeric" autocomplete="one-time-code" maxlength="12" /></label>
                <p class="actions">
                  <button type="submit" class="go" [disabled]="store.busy()">Reopen</button>
                  <button type="button" (click)="cancel('.bar .quiet')">Cancel</button>
                </p>
              </form>
            } @else {
              <form class="bar" novalidate (submit)="look($event, through.value)">
                <label>Close through <input #through type="date" [max]="yesterday()" [value]="chosen()" (input)="chosen.set(through.value); store.forget()" /></label>
                <button type="submit" [disabled]="store.busy()">Look before closing</button>
                @if (now.closedThrough) {
                  <button type="button" class="quiet" (click)="askReopen()">Reopen the books…</button>
                }
              </form>
            }
            @if (store.problem()) {
              <app-notice wrong>{{ store.problem() }}</app-notice>
            }
            @if (step.kind === 'planned') {
              @let plan = step.plan;
              <section aria-labelledby="before">
                <h2 id="before" tabindex="-1">Before closing through {{ day(step.through) }}</h2>
                @if (plan.lineCount) {
                  <details>
                    <summary>{{ count(plan.lineCount, 'bank line is', 'bank lines are') }} not coded or left out</summary>
                    <ul>
                      @for (line of plan.lines; track line.id) {
                        <li><a routerLink="/bank/lines" [queryParams]="{ account: line.bankAccount, line: line.id, show: 'all' }">{{ day(line.date) }} {{ line.description }}</a> <span class="num">{{ amount(line.amount) }} {{ line.currency }}</span></li>
                      }
                    </ul>
                    @if (plan.lineCount > plan.lines.length) {
                      <p class="muted">The oldest {{ plan.lines.length }} are listed.</p>
                    }
                  </details>
                }
                @if (plan.draftCount) {
                  <details>
                    <summary>{{ count(plan.draftCount, 'draft bill is', 'draft bills are') }} not approved</summary>
                    <ul>
                      @for (draft of plan.drafts; track draft.id) {
                        <li><a [routerLink]="['/purchases/bills/drafts', draft.id]">{{ day(draft.date) }} {{ draft.supplier ?? 'No supplier' }} {{ draft.number }}</a></li>
                      }
                    </ul>
                    @if (plan.draftCount > plan.drafts.length) {
                      <p class="muted">The oldest {{ plan.drafts.length }} are listed.</p>
                    }
                  </details>
                }
                @if (plan.unfiled.length) {
                  <details>
                    <summary>{{ count(plan.unfiled.length, 'GST period is', 'GST periods are') }} not recorded as filed</summary>
                    <ul>
                      @for (period of plan.unfiled; track period.end) {
                        <li><a routerLink="/tax/return" [queryParams]="{ periodEnd: period.end }">{{ day(period.start) }} to {{ day(period.end) }}</a></li>
                      }
                    </ul>
                  </details>
                }
                @if (plan.pending) {
                  <app-notice>{{ count(plan.pending, 'booking', 'bookings') }} dated on or before {{ day(step.through) }} {{ plan.pending === 1 ? 'is' : 'are' }} still on the way to the ledger, so the books cannot be closed yet.</app-notice>
                  <p><button type="button" [disabled]="store.busy()" (click)="store.look(step.through)">Look again</button></p>
                } @else {
                  @if (!plan.lineCount && !plan.draftCount && !plan.unfiled.length) {
                    <p>Nothing is left uncoded, unapproved or unfiled in these days.</p>
                  }
                  <form novalidate (submit)="close($event, typed)" aria-label="Close the books">
                    <p>{{ closing(step.through) }}</p>
                    <label class="code">Code from your authenticator app <input #typed inputmode="numeric" autocomplete="one-time-code" maxlength="12" /></label>
                    <p class="actions">
                      <button type="submit" class="go" [disabled]="store.busy()">Close the books through {{ day(step.through) }}</button>
                      <button type="button" (click)="cancel('.bar input')">Cancel</button>
                    </p>
                  </form>
                }
              </section>
            }
            <p class="muted">Closing and reopening need a code.</p>
            <app-no-authenticator />
          }
          <section aria-labelledby="history">
            <h2 id="history">History</h2>
            @if (now.history.length) {
              <table class="rows fit">
                <thead>
                  <tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th></tr>
                </thead>
                <tbody>
                  @for (change of now.history; track change.at) {
                    <tr><td>{{ when(change.at) }}</td><td>{{ change.by }}</td><td>{{ what(change) }}</td></tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="muted">The books have never been closed.</p>
            }
          </section>
        }
      }
    </app-page>
  `,
  styles: `
    form:not(.bar),
    section {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      max-width: 44rem;
    }
    section {
      margin-top: var(--s4);
    }
    p,
    h2,
    ul {
      margin: 0;
    }
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      padding: 0;
      font-weight: var(--strong);
    }
    label:not(.check) {
      max-width: 20rem;
    }
    summary {
      cursor: pointer;
      padding: var(--s2) 0;
    }
    .now {
      font-weight: var(--strong);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
    li,
    td {
      overflow-wrap: anywhere;
    }
    .num {
      margin-inline-start: var(--s3);
      white-space: nowrap;
    }
  `,
})
export class CloseBooksComponent {
  readonly through = input<string>();
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly session = journalSession();
  protected readonly store = new CloseStore(inject(API), this.session);
  protected readonly partly = signal(false);
  protected readonly kept = signal('');
  protected readonly closed = closedWords;
  protected readonly closing = closingWords;
  protected readonly reopening = reopeningWords;
  protected readonly what = changeWords;
  protected readonly count = count;
  protected readonly day = day;

  protected readonly chosen = linkedSignal({
    source: () => {
      const now = this.store.state();
      return dayAsked(this.through()) ?? (now.kind === 'ready' ? now.offer : null) ?? '';
    },
    computation: (day) => day,
  });

  constructor() {
    void this.store.load();
  }

  protected yesterday(): string {
    return dayBefore(this.session.today());
  }

  protected amount(minor: string): string {
    return formatFigure(minor, this.session.decimals());
  }

  protected when(instant: string): string {
    const zone = this.session.timeZone();
    return `${day(today(zone, new Date(instant)))}, ${clock(instant, zone)}`;
  }

  protected async look(event: Event, through: string): Promise<void> {
    event.preventDefault();
    await this.store.look(through);
    this.#focus('#before');
  }

  protected askReopen(): void {
    this.partly.set(false);
    this.kept.set('');
    this.store.askReopen();
    this.#focus('form h2');
  }

  protected cancel(opener: string): void {
    this.store.forget();
    this.#focus(opener);
  }

  protected async close(event: Event, code: HTMLInputElement): Promise<void> {
    event.preventDefault();
    if (!(await this.store.close(code.value))) code.select();
  }

  protected async reopen(event: Event, code: HTMLInputElement): Promise<void> {
    event.preventDefault();
    if (!(await this.store.reopen(this.partly() ? this.kept() : null, code.value))) code.select();
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
