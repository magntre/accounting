import { Component, inject, resource, signal, viewChild, ElementRef, Injector } from '@angular/core';
import { RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { UnlockComponent } from '../journals/unlock.component.ts';
import { movedDay } from '../moved-words.ts';
import { RateLinkComponent } from '../rates/rate-link.component.ts';
import { API } from '../services.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { refusedBookings, type RefusedBooking } from './figures-api.ts';
import { firstJournal, RefusedStore } from './refused-state.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-refused-bookings',
  imports: [NoticeComponent, PageComponent, RateLinkComponent, RouterLink, UnlockComponent, SayDirective],
  template: `
    <app-page heading="Refused bookings">
      <a back routerLink="/overview/summary"><span aria-hidden="true">‹</span> Summary</a>
      @if (refused.value()?.bookings?.length) {
        <p say>These are not in the books.</p>
      }
      @if (store.state().notice) {
        <p appSay>{{ store.state().notice }}</p>
      }
      @if (refused.isLoading() && !refused.hasValue()) {
        <p role="status">Loading…</p>
      } @else if (refused.error()) {
        <app-notice wrong>We could not read the refused bookings.</app-notice>
        <button type="button" (click)="refused.reload()">Try again</button>
      } @else if (refused.value(); as found) {
        @if (found.bookings.length) {
          @if (found.total > found.bookings.length) {
            <p>Showing the oldest {{ found.bookings.length }} of {{ found.total }}.</p>
          }
          @let first = firstJournal(found.bookings);
          <ul>
            @for (booking of found.bookings; track booking.key) {
              <li>
                <h2>{{ booking.what }}</h2>
                <p class="muted">{{ day(booking.date) }}, {{ amounts(booking) }}</p>
                <p>{{ booking.reason }} {{ booking.action }}</p>
                @if (booking.bill) {
                  <p><a [routerLink]="['/purchases/bills', booking.bill]">Open the bill</a></p>
                }
                @if (booking.payRun) {
                  <p><a [routerLink]="['/purchases/pay-runs', booking.payRun]">Open the pay run</a></p>
                }
                @if (booking.posting === first) {
                  <app-unlock />
                }
                @if (booking.step || booking.canDeal) {
                  @let line = store.state().line?.posting === booking.posting ? store.state().line : null;
                  @let waiting = store.state().busy || (booking.step === 'journal' && !unlock()?.unlocked());
                  @if (line?.problem) {
                    <app-notice wrong>{{ line!.problem }}</app-notice>
                  }
                  @if (line?.rate) {
                    <app-rate-link />
                  }
                  @if (line?.moved) {
                    <p>The books are closed for its day. It will be booked on {{ movedTo(line!.moved!) }}, the first day that is open. Reports up to the day before stay as they are.</p>
                  }
                  @if (noting() === booking.posting) {
                    <form novalidate (submit)="dealt($event, booking, note.value)">
                      <label>Where it is entered <textarea #note rows="2" maxlength="500"></textarea></label>
                      <p class="steps">
                        <button type="submit" class="go" [disabled]="store.state().busy">Mark as dealt with</button>
                        <button type="button" (click)="keep(booking.posting)">Cancel</button>
                      </p>
                    </form>
                  } @else {
                    <p class="steps">
                      @if (booking.step) {
                        <button type="button" [disabled]="waiting" (click)="store.again(booking, line?.moved)">
                          {{ line?.moved ? 'Book it on ' + movedTo(line!.moved!) : booking.step === 'payment' ? 'Try to book it' : 'Book it again' }}
                        </button>
                      }
                      @if (booking.canDeal) {
                        <button type="button" [attr.data-note]="booking.posting" (click)="noting.set(booking.posting)">Mark as dealt with</button>
                      }
                    </p>
                  }
                }
              </li>
            }
          </ul>
        } @else {
          <p>No booking is refused.</p>
        }
      }
    </app-page>
  `,
  styles: `
    ul {
      max-width: 44rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      padding: var(--s3) 0;
      border-bottom: 1px solid var(--line);
      overflow-wrap: anywhere;
    }
    li h2,
    li p {
      margin: 0;
      font-size: var(--body);
    }
    form {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      padding-top: var(--s3);
    }
    li app-notice {
      display: block;
      margin-top: var(--s3);
    }
    li app-unlock {
      padding-top: var(--s3);
    }
    li .steps {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
      padding-top: var(--s3);
    }
  `,
})
export class RefusedBookingsComponent {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #api = inject(API);
  protected readonly refused = resource({ loader: () => refusedBookings(this.#api) });
  protected readonly store = new RefusedStore(this.#api, () => this.refused.reload());
  protected readonly unlock = viewChild(UnlockComponent);
  protected readonly noting = signal('');
  protected readonly movedTo = movedDay;

  protected readonly firstJournal = firstJournal;

  protected async dealt(event: Event, booking: RefusedBooking, note: string): Promise<void> {
    event.preventDefault();
    if (await this.store.dealt(booking, note)) this.noting.set('');
  }

  protected keep(posting: string): void {
    this.noting.set('');
    focusAfterRender(this.#host.nativeElement, `[data-note="${CSS.escape(posting)}"]`, this.#injector);
  }

  protected day(date: string): string {
    return formatDay(date, 0);
  }

  protected amounts({ amounts }: RefusedBooking): string {
    return amounts.map(({ total, decimals }) => (decimals === null ? `an amount in ${total.currency}` : `${formatFigure(total.amount, decimals)} ${total.currency}`)).join(' and ');
  }
}
