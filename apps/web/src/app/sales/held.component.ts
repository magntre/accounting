import { afterNextRender, Component, ElementRef, inject, Injector } from '@angular/core';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import type { HeldInvoice } from './held-api.ts';
import { HeldInvoicesStore, type Decision } from './held-state.ts';
import { listProblem, reasonWords } from './held-texts.ts';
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
      <p say class="muted">Sales invoices that were sent here and are not in the books. Each says why.</p>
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
              <tbody>
                @for (invoice of now.invoices; track invoice.invoiceId) {
                  <tr>
                    <td class="details">
                      {{ invoice.number || 'No number' }}
                      @if (invoice.customer) {
                        <span>{{ invoice.customer }}</span>
                      }
                      <span class="muted">{{ reason(invoice.reason) }}</span>
                      @if (invoice.reason === 'NO_RATE') {
                        <app-rate-link />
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
                            <input name="note" autocomplete="off" maxlength="500" aria-describedby="note-help" />
                          </label>
                          <p class="muted" id="note-help">Say what you checked or why. It is kept with your name.</p>
                          <p class="muted">Try to book it once the cause is put right. Dismiss it to leave it out of the books; a changed version is looked at afresh.</p>
                          @if (step.kind === 'refused') {
                            <app-notice wrong>{{ step.words }} <app-chart-link [said]="step.words" /></app-notice>
                          }
                          <p class="actions">
                            <button class="go" type="submit" [disabled]="busy">Try to book it</button>
                            <button type="button" [disabled]="busy" (click)="decide($event, 'dismiss')">Dismiss</button>
                            <button type="button" class="quiet" [disabled]="busy" (click)="close()">Close</button>
                          </p>
                        </form>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          } @else if (now.next === null) {
            <p>Nothing is held. Every invoice sent here is in the books or was dismissed.</p>
          }
          @if (now.next !== null) {
            @if (now.more !== 'idle' && now.more !== 'reading') {
              <app-notice wrong>{{ problem(now.more) }}</app-notice>
            }
            <p><button type="button" [disabled]="now.more === 'reading'" (click)="store.more()">Show more</button></p>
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
  protected readonly reason = reasonWords;
  protected readonly problem = listProblem;

  constructor() {
    void this.store.load();
  }

  protected day(date: string): string {
    return date && formatDay(date, this.#year);
  }

  protected total({ total, decimals }: HeldInvoice): string {
    if (!total) return 'Unreadable';
    const session = this.#session.state();
    const home = session.kind === 'signed-in' ? session.session.currency : '';
    const figure = formatFigure(total.amount, decimals!);
    return total.currency === home ? figure : `${figure} ${total.currency}`;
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
