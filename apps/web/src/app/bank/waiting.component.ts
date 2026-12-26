import { Component, inject, resource, signal } from '@angular/core';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { hostOf } from '../assistants/assistants-texts.ts';
import { API } from '../services.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import { BookingComponent } from './booking.component.ts';
import { confirmProposal, rejectProposal, waitingProposals, type WaitingProposal } from './coding-api.ts';
import { codingProblems, exchangeText } from './coding-texts.ts';

@Component({
  selector: 'app-waiting',
  imports: [BookingComponent, NoticeComponent, PageComponent],
  template: `
    <app-page heading="Waiting for you">
      <p say class="muted">What your assistants have prepared. Nothing is booked until you confirm it.</p>
      @if (notice()) {
        <app-notice role="status">{{ notice() }}</app-notice>
      }
      @if (problems().length) {
        <app-notice wrong>
          @for (problem of problems(); track $index) {
            <span>{{ problem }}</span>
          }
        </app-notice>
      }
      @if (list.error()) {
        <app-notice wrong>We could not load what is waiting. Nothing was changed.</app-notice>
        <button type="button" (click)="list.reload()">Try again</button>
      } @else if (list.hasValue()) {
        @for (each of list.value(); track each.id) {
          <section [attr.aria-label]="day(each.line.date) + ', ' + each.line.description">
            <h2>{{ day(each.line.date) }} · {{ each.line.description }} · {{ money(each, each.line.amount.amount) }} {{ each.line.amount.currency }}</h2>
            <p class="muted">{{ each.line.account }}. Prepared by {{ host(each.assistant) }}.</p>
            @if (each.coding; as coding) {
              <app-booking caption="What will be booked" [entry]="coding.entry" [decimals]="each.line.decimals" />
              @if (coding.rate; as rate) {
                <p class="muted">{{ exchange(rate, each) }}</p>
              }
              @if (coding.contact; as contact) {
                <p class="muted">{{ contact.name }}{{ contact.id === null ? ', who is added to contacts' : '' }}</p>
              }
              @if (coding.note) {
                <p class="muted">Note: {{ coding.note }}</p>
              }
              @for (row of coding.tax; track $index) {
                <p class="muted">{{ taxName(row.code) }}: {{ money(each, row.tax.amount) }} tax on {{ money(each, row.net.amount) }}</p>
              }
              @for (row of coding.paid; track $index) {
                <p class="muted">Pays {{ money(each, row.amount.amount) }} of {{ row.kind }} {{ row.number }}</p>
              }
              @for (warning of coding.warnings; track $index) {
                <app-notice>{{ warning }}</app-notice>
              }
            }
            @for (problem of why(each); track $index) {
              <app-notice wrong>{{ problem }}</app-notice>
            }
            <p class="answers">
              @if (!each.problems.length) {
                <button type="button" class="go" [disabled]="busy()" (click)="confirm(each)">Confirm and book</button>
              }
              <button type="button" [disabled]="busy()" (click)="reject(each)">Reject</button>
            </p>
          </section>
        } @empty {
          <p role="status">Nothing is waiting for you.</p>
        }
      } @else {
        <p class="muted" role="status">Loading…</p>
      }
    </app-page>
  `,
  styles: `
    p,
    h2 {
      margin: 0;
    }
    h2 {
      font-size: inherit;
      overflow-wrap: anywhere;
    }
    section {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
      padding-block: var(--s4);
    }
    section + section {
      border-top: 1px solid var(--line);
    }
    .answers {
      display: flex;
      gap: var(--s3);
    }
  `,
})
export class WaitingComponent {
  readonly #api = inject(API);
  protected readonly list = resource({ loader: () => waitingProposals(this.#api) });
  protected readonly busy = signal(false);
  protected readonly notice = signal('');
  protected readonly problems = signal<readonly string[]>([]);
  protected readonly host = hostOf;

  protected taxName(code: string): string {
    return codeLabels[code] ?? code;
  }

  protected day(date: string): string {
    return formatDay(date, new Date().getFullYear());
  }

  protected money(proposal: WaitingProposal, amount: string): string {
    return formatFigure(amount, proposal.line.decimals);
  }

  protected exchange(rate: NonNullable<NonNullable<WaitingProposal['coding']>['rate']>, { coding, line }: WaitingProposal): string {
    const home = coding?.entry.find((each) => each.amount.currency !== line.amount.currency)?.amount.currency;
    return exchangeText(rate, line.amount.currency, home, new Date().getFullYear());
  }

  protected why({ problems }: WaitingProposal): string[] {
    return problems.length ? codingProblems(new ApiError(409, 'conflict', '', problems), false) : [];
  }

  protected confirm({ id, plan }: WaitingProposal): Promise<void> {
    return this.#decide(() => confirmProposal(this.#api, id, plan), 'Confirmed. The booking is on its way to the ledger.');
  }

  protected reject({ id }: WaitingProposal): Promise<void> {
    return this.#decide(() => rejectProposal(this.#api, id), 'Rejected. Nothing was booked.');
  }

  async #decide(send: () => Promise<void>, done: string): Promise<void> {
    this.busy.set(true);
    this.notice.set('');
    this.problems.set([]);
    try {
      await send();
      this.notice.set(done);
    } catch (error) {
      this.problems.set(error instanceof ApiError ? codingProblems(error, false) : ['That did not work. Try again.']);
    }
    this.list.reload();
    this.busy.set(false);
  }
}
