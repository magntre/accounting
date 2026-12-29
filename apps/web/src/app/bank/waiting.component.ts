import { afterNextRender, Component, ElementRef, inject, Injector } from '@angular/core';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { hostOf } from '../assistants/assistants-texts.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { API } from '../services.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import { BookingComponent } from './booking.component.ts';
import type { ConversionPlan, WaitingProposal } from './coding-api.ts';
import { apartText, madeRate, movedText } from './conversion-texts.ts';
import { claimedQuestion, differenceText, exchangeText, preparedPaidText, taxedText } from './coding-texts.ts';
import { bookedOn, WaitingStore, whyWaiting } from './waiting-state.ts';
import { unrated } from '../rates/rates-texts.ts';
import { RateLinkComponent } from '../rates/rate-link.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-waiting',
  imports: [BookingComponent, FinalYearComponent, NoticeComponent, PageComponent, RateLinkComponent, ChartLinkComponent, SayDirective],
  template: `
    <app-page heading="Waiting for you">
      <p say class="muted">What your assistants have prepared. Nothing is booked until you confirm it.</p>
      @let now = store.state();
      @if (now.notice) {
        <app-notice class="said" tabindex="-1">{{ now.notice }}</app-notice>
      }
      @if (now.problems.length) {
        <app-notice wrong class="said" tabindex="-1">
          @for (problem of now.problems; track $index) {
            <span>{{ problem }}</span>
          }
          <app-chart-link [said]="now.problems" />
        </app-notice>
      }
      @if (now.unrated; as missing) {
        <app-rate-link [currencies]="missing" />
      }
      @if (now.unread) {
        <app-notice wrong>We could not load what is waiting.</app-notice>
        <button type="button" (click)="store.load()">Try again</button>
      } @else if (now.proposals) {
        @for (each of now.proposals; track each.id) {
          <section [attr.aria-label]="day(each.line.date) + ', ' + each.line.description">
            <h2 tabindex="-1">{{ day(each.line.date) }} · {{ each.line.description }} · {{ money(each, each.line.amount.amount) }} {{ each.line.amount.currency }}</h2>
            <p class="muted">{{ each.line.account }}. Prepared by {{ host(each.assistant) }}.</p>
            @if (each.coding; as coding) {
              @if (coding.moved; as late) {
                <app-notice>
                  @for (words of movedWords(late, each.line.date); track $index) {
                    <span>{{ words }}</span>
                  }
                </app-notice>
              }
              <app-booking caption="What will be booked" [entry]="coding.entry" [decimals]="each.line.decimals" />
              @if (coding.rate; as rate) {
                <p class="muted">{{ exchange(rate, each) }}</p>
              }
              @if (coding.contact) {
                <p class="muted">{{ payee(each) }}</p>
              }
              @if (coding.note) {
                <p class="muted">Note from the assistant: {{ coding.note }}</p>
              }
              @for (row of coding.tax; track $index) {
                <p class="muted">{{ taxed(each, row) }}</p>
                @if (row.claimed !== undefined) {
                  <p class="muted">{{ claimedQuestion }} {{ row.claimed ? 'Yes' : 'No, I never had its tax invoice' }}</p>
                }
              }
              @for (row of coding.paid; track $index) {
                <p class="muted">{{ paidText(row, each.line) }}</p>
              }
              @if (coding.exchange; as difference) {
                <p class="muted">{{ differenceWords(each, difference) }} on this line.</p>
              }
              @for (warning of coding.warnings; track $index) {
                <app-notice>{{ warning }}</app-notice>
              }
              @for (hint of coding.hints; track $index) {
                <p class="muted">{{ hint }}</p>
              }
            }
            @if (each.conversion; as conversion) {
              @let other = conversion.other;
              <p>With {{ day(other.date) }} · {{ other.description }} · {{ money({ line: other }, other.amount.amount) }} {{ other.amount.currency }}, in {{ other.account }}.</p>
              @if (conversion.plan; as plan) {
                <p>{{ converted(plan, other.account) }}</p>
                <p class="muted">{{ made(plan) }}</p>
                @if (plan.rate; as rate) {
                  <p class="muted">{{ valued(rate, plan) }}</p>
                }
                @if (plan.apart; as days) {
                  <app-notice>{{ apartText(days) }}</app-notice>
                }
                @if (plan.moved; as late) {
                  <app-notice>
                    @for (words of movedWords(late, plan.date); track $index) {
                      <span>{{ words }}</span>
                    }
                  </app-notice>
                }
                <app-final-year [date]="plan.moved?.bookedOn ?? plan.date" />
                <app-booking caption="What will be booked" [entry]="plan.entry" [decimals]="each.line.decimals" />
              }
            }
            @for (problem of whyWaiting(each); track $index) {
              <app-notice wrong>{{ problem }} <app-chart-link [said]="problem" /></app-notice>
            }
            @if (unrated(each.problems); as missing) {
              <app-rate-link [currencies]="missing" [date]="each.line.date" />
            }
            <p class="answers">
              @if (!each.problems.length) {
                <button type="button" class="go" [disabled]="now.busy" (click)="confirm(each, $index)">{{ movedTo(each) ? 'Confirm and book on ' + movedDay(movedTo(each)!) : 'Confirm and book' }}</button>
              }
              <button type="button" [disabled]="now.busy" (click)="reject(each, $index)">Reject</button>
            </p>
          </section>
        } @empty {
          <p appSay>Nothing is waiting for you.</p>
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
    span {
      display: block;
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
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new WaitingStore(inject(API));
  protected readonly host = hostOf;
  protected readonly movedWords = movedWords;
  protected readonly claimedQuestion = claimedQuestion;
  protected readonly movedDay = movedDay;

  constructor() {
    void this.store.load();
  }

  protected converted(plan: ConversionPlan, other: string): string {
    return movedText(plan, true, other);
  }

  protected valued(rate: NonNullable<ConversionPlan['rate']>, plan: ConversionPlan): string {
    return exchangeText(rate, plan.bought.currency, plan.home, new Date().getFullYear());
  }

  protected readonly made = madeRate;
  protected readonly apartText = apartText;
  protected readonly movedTo = bookedOn;
  protected readonly whyWaiting = whyWaiting;

  protected taxName(code: string): string {
    return codeLabels[code] ?? code;
  }

  protected day(date: string): string {
    return formatDay(date, new Date().getFullYear());
  }

  protected money(proposal: Pick<WaitingProposal, 'line'>, amount: string): string {
    return formatFigure(amount, proposal.line.decimals);
  }

  protected taxed({ line }: WaitingProposal, { code, tax, net }: NonNullable<WaitingProposal['coding']>['tax'][number]): string {
    return taxedText(this.taxName(code), { code, tax: tax.amount, net: net.amount }, line.amount.amount.startsWith('-'), line.decimals);
  }

  protected paidText(row: NonNullable<WaitingProposal['coding']>['paid'][number], line: WaitingProposal['line']): string {
    return preparedPaidText(row, line.amount.currency, line.decimals);
  }

  protected differenceWords(proposal: WaitingProposal, difference: { readonly amount: string; readonly currency: string }): string {
    return differenceText(difference, proposal.line.decimals);
  }

  protected exchange(rate: NonNullable<NonNullable<WaitingProposal['coding']>['rate']>, { coding, line }: WaitingProposal): string {
    const home = coding?.entry.find((each) => each.amount.currency !== line.amount.currency)?.amount.currency;
    return exchangeText(rate, line.amount.currency, home, new Date().getFullYear());
  }

  protected readonly unrated = unrated;

  protected payee({ line, coding }: WaitingProposal): string {
    const contact = coding!.contact!;
    const label = BigInt(line.amount.amount) < 0n ? 'Paid to' : 'Received from';
    return `${label} ${contact.name}${contact.id === null ? ', who is added to contacts' : ''}.`;
  }

  protected async confirm(proposal: WaitingProposal, at: number): Promise<void> {
    if (await this.store.confirm(proposal)) this.#focus(at);
  }

  protected async reject(proposal: WaitingProposal, at: number): Promise<void> {
    if (await this.store.reject(proposal)) this.#focus(at);
  }

  #focus(at: number): void {
    afterNextRender(
      () => {
        const headings = this.#host.nativeElement.querySelectorAll<HTMLElement>('section h2');
        const notice = this.#host.nativeElement.querySelector<HTMLElement>('app-notice.said');
        const next = this.store.state().problems.length ? notice : (headings[Math.min(at, headings.length - 1)] ?? notice);
        next?.focus();
      },
      { injector: this.#injector },
    );
  }
}
