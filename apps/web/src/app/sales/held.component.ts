import { afterNextRender, Component, ElementRef, inject, Injector } from '@angular/core';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import type { HeldInvoice } from './held-api.ts';
import { bookDay, byReason, HeldInvoicesStore, unlike, type Decision } from './held-state.ts';
import { alikeWords, asideWords, batchDayWords, bookAllWords, dismissWords, lateDayWords, leavesOutWords, leftAgainWords, leftBeforeWords, leftWords, neverHadWords, leaveOutWords, listProblem, heldWords, gatewaysNeeded, lateEntryWords, startingNote } from './held-texts.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { RateLinkComponent } from '../rates/rate-link.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-held-invoices',
  imports: [NoticeComponent, PageComponent, RateLinkComponent, ChartLinkComponent],
  template: `
    @let now = store.list();
    @let chosen = store.chosen();
    @let step = store.step();
    @let busy = step.kind === 'sending';
    <app-page heading="Held invoices">
      <p say class="muted">Sales invoices that need a decision. Each says why.</p>
      @if (step.kind === 'done') {
        <app-notice>{{ step.words }}</app-notice>
      }
      @if (step.kind === 'refused' && !chosen) {
        <app-notice wrong>{{ step.words }} <app-chart-link [said]="step.words" /></app-notice>
      }
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading held invoices…</p>
        }
        @case ('failed') {
          <app-notice wrong>
            {{ problem(now.error) }}
            @if (now.error.requestId) {
              Reference: {{ now.error.requestId }}
            }
          </app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          @if (now.invoices.length) {
            <table class="rows">
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col">Date</th>
                  <th scope="col" class="amount">Total</th>
                </tr>
              </thead>
              @for (group of groups(now.invoices); track group.reason) {
              <tbody>
                <tr>
                  <th scope="rowgroup" colspan="3" class="details">
                    {{ reason(group.invoices) }} ({{ group.invoices.length }})
                    <app-chart-link [said]="reason(group.invoices)" [needed]="needed(group.invoices)" />
                    @if (group.reason === 'NO_RATE') {
                      <app-rate-link />
                    }
                  </th>
                </tr>
                @let on = dayFor({ reason: group.reason }, now);
                @let ready = bookable(group.invoices);
                @if (on && group.invoices.length > 1 && ready.length) {
                  <tr>
                    <td colspan="3">
                      <form novalidate [attr.aria-label]="group.reason === 'PERIOD_CLOSED' ? 'Book all dated in a closed period' : 'Book all from before the books'" (submit)="bookAll($event, group.reason)">
                        @if (group.reason === 'PERIOD_CLOSED') {
                          <p class="muted">{{ lateDay(day(on), ready.length) }}</p>
                        } @else {
                          <p>{{ neverHad }} <app-chart-link [said]="neverHad" /></p>
                          <p class="muted">{{ batchDay(day(on), ready.length) }}</p>
                          @if (ready.length < group.invoices.length) {
                            <p class="muted">{{ aside(group.invoices.length - ready.length) }}</p>
                          }
                        }
                        <label>
                          Note for all of these
                          <input name="note" autocomplete="off" maxlength="500" [value]="startingNote(group.reason)" />
                        </label>
                        <p class="actions">
                          <button class="go" type="submit" [disabled]="busy">{{ bookAllLabel(ready.length, now.next === null && ready.length === group.invoices.length, day(on)) }}</button>
                        </p>
                      </form>
                    </td>
                  </tr>
                }
                @for (invoice of group.invoices; track invoice.invoiceId) {
                  <tr>
                    <td class="details">
                      {{ invoice.number || 'No number' }}
                      @if (invoice.customer) {
                        <span>{{ invoice.customer }}</span>
                      }
                      @if (invoice.leftBefore.length) {
                        <span>{{ leftBefore(invoice.leftBefore) }}</span>
                      }
                      @if (invoice.alike.length) {
                        <span>Looks like open invoice {{ invoice.alike.join(', ') }}</span>
                      }
                      <button class="quiet" type="button" [attr.data-invoice]="invoice.invoiceId" [attr.aria-label]="'Decide on ' + (invoice.number || 'the invoice with no number')" [disabled]="busy" (click)="choose(invoice)">Decide</button>
                    </td>
                    <td class="day">{{ day(invoice.date) }}</td>
                    <td class="amount">{{ total(invoice) }}</td>
                  </tr>
                  @if (chosen?.invoiceId === invoice.invoiceId) {
                    <tr>
                      <td colspan="3">
                        <form novalidate [attr.aria-label]="'Decide on ' + (chosen!.number || 'the invoice with no number')" (submit)="decide($event, 'release')" (keydown.escape)="close()">
                          <label>
                            Note
                            <input name="note" autocomplete="off" maxlength="500" aria-describedby="note-help" [value]="startingNote(chosen!.reason)" />
                          </label>
                          <p class="muted" id="note-help">Say what you checked or why. It is kept with your name.</p>
                          @let chosenDay = dayFor(chosen!, now);
                          @if (chosen!.alike.length) {
                            <app-notice wrong>{{ alike(chosen!.alike, chosen!.number) }} <app-chart-link [said]="alike(chosen!.alike, chosen!.number)" /></app-notice>
                          }
                          @if (chosenDay && chosen!.reason === 'PERIOD_CLOSED') {
                            <p class="muted">{{ lateEntry(chosen!, day(chosenDay)) }}{{ chosen!.dismissable && !chosen!.leavesOut ? ' ' + dismiss : '' }}{{ chosen!.leavable ? leaveOutWords : '' }}</p>
                          } @else if (chosenDay) {
                            <p>{{ neverHad }} <app-chart-link [said]="neverHad" /></p>
                            <p class="muted">It is booked on {{ day(chosenDay) }}, so the sale counts from that day. Only payments dated after the opening day are booked, and GST falls due with each. Dismiss it if its payment is already in the books some other way.</p>
                          } @else if (chosen!.leftBefore.length) {
                            <p class="muted">{{ leftAgain(chosen!.leftBefore.length, chosen!.leavesOut) }}</p>
                          } @else if (chosen!.leavesOut) {
                            <p class="muted">Try to book it once the cause is put right.</p>
                          } @else {
                            <p class="muted">Try to book it once the cause is put right.{{ chosen!.dismissable ? ' ' + dismiss : '' }}{{ chosen!.leavable ? leaveOutWords : '' }}</p>
                          }
                          @if (chosen!.leavesOut && chosen!.dismissable && !chosen!.leftBefore.length) {
                            <p class="muted">{{ leavesOut(chosen!.leavesOut) }}</p>
                          }
                          @if (step.kind === 'refused') {
                            <app-notice wrong>{{ step.words }} <app-chart-link [said]="step.words" /></app-notice>
                          }
                          <p class="actions">
                            <button class="go" type="submit" [disabled]="busy">{{ chosenDay ? 'Book it on ' + day(chosenDay) : 'Try to book it' }}</button>
                            @if (chosen!.dismissable) {
                              <button type="button" [disabled]="busy" (click)="decide($event, 'dismiss')">Dismiss</button>
                            }
                            @if (chosen!.leavable) {
                              <button type="button" [disabled]="busy" (click)="decide($event, 'leaveOut')">Leave it out of the books</button>
                            }
                            <button type="button" class="quiet" [disabled]="busy" (click)="close()">Close</button>
                          </p>
                        </form>
                      </td>
                    </tr>
                  }
                }
              </tbody>
              }
            </table>
          } @else if (now.next === null) {
            <p>Nothing is held.{{ now.leftOut.count ? '' : ' Every invoice sent here is in the books or was dismissed.' }}</p>
          }
          @if (now.next !== null) {
            @if (now.more !== 'idle' && now.more !== 'reading') {
              <app-notice wrong>{{ problem(now.more) }}</app-notice>
            }
            <p><button type="button" [disabled]="now.more === 'reading'" (click)="store.more()">Show more</button></p>
          }
          @if (now.leftOut.count) {
            <details>
              <summary class="muted">{{ left(now.leftOut.count) }}</summary>
              <table class="rows">
                <thead>
                  <tr>
                    <th scope="col">Invoice</th>
                    <th scope="col">Date</th>
                    <th scope="col" class="amount">Total</th>
                  </tr>
                </thead>
                <tbody>
                  @for (invoice of now.leftOut.invoices; track $index) {
                    <tr>
                      <td class="details">
                        {{ invoice.number || 'No number' }}
                        <span>{{ invoice.customer }}</span>
                      </td>
                      <td class="day">{{ day(invoice.date) }}</td>
                      <td class="amount">{{ total(invoice) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
              @if (now.leftOut.invoices.length < now.leftOut.count) {
                <p class="muted">The first {{ now.leftOut.invoices.length }} are shown.</p>
              }
            </details>
          }
        }
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0;
    }
    form {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      max-width: 32rem;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
    }
    .details span {
      display: block;
      font-weight: 400;
    }
  `,
})
export class HeldInvoicesComponent {
  protected readonly store = new HeldInvoicesStore(inject(API));
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #year = new Date().getFullYear();
  protected readonly reason = ([first, ...rest]: readonly HeldInvoice[]) => heldWords(first!, ...rest);
  protected readonly needed = gatewaysNeeded;
  protected readonly lateEntry = lateEntryWords;
  protected readonly problem = listProblem;
  protected readonly groups = byReason;
  protected readonly startingNote = startingNote;
  protected readonly dayFor = bookDay;
  protected readonly bookable = unlike;
  protected readonly alike = alikeWords;
  protected readonly dismiss = dismissWords;
  protected readonly neverHad = neverHadWords;
  protected readonly leaveOutWords = leaveOutWords;
  protected readonly left = leftWords;
  protected readonly leftBefore = leftBeforeWords;
  protected readonly leftAgain = leftAgainWords;
  protected readonly leavesOut = leavesOutWords;
  protected readonly batchDay = batchDayWords;
  protected readonly lateDay = lateDayWords;
  protected readonly aside = asideWords;
  protected readonly bookAllLabel = bookAllWords;

  constructor() {
    void this.store.load();
  }

  protected day(date: string): string {
    return date && formatDay(date, this.#year);
  }

  protected total({ total, decimals }: Pick<HeldInvoice, 'total' | 'decimals'>): string {
    if (!total) return 'Unreadable';
    const session = this.#session.state();
    const home = session.kind === 'signed-in' ? session.session.currency : '';
    const figure = formatFigure(total.amount, decimals!);
    return total.currency === home ? figure : `${figure} ${total.currency}`;
  }

  protected async bookAll(event: Event, reason: string): Promise<void> {
    event.preventDefault();
    const note = (event.target as HTMLFormElement).querySelector('input')!.value;
    await this.store.bookAll(reason, note, (day) => this.day(day));
    this.#focus('h1');
  }

  protected choose(invoice: HeldInvoice): void {
    this.store.choose(invoice);
    this.#focus('input[name="note"]');
  }

  protected close(): void {
    const invoice = this.store.chosen()?.invoiceId;
    this.store.choose(null);
    this.#focus(`[data-invoice="${CSS.escape(invoice ?? '')}"]`);
  }

  protected async decide(event: Event, how: Decision): Promise<void> {
    event.preventDefault();
    const form = (event.target as HTMLElement).closest('form')!;
    await this.store.decide(how, form.querySelector('input')!.value);
    this.#focus(this.store.chosen() ? 'input[name="note"]' : 'h1');
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
