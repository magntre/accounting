import { Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { refusedBookings, type RefusedBooking } from './figures-api.ts';

@Component({
  selector: 'app-refused-bookings',
  imports: [NoticeComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Bookings the books refused">
      <a back routerLink="/overview/summary"><span aria-hidden="true">‹</span> Summary</a>
      @if (refused.value()?.bookings?.length) {
        <p say>These are not in the books.</p>
      }
      @if (refused.isLoading()) {
        <p role="status">Loading…</p>
      } @else if (refused.error()) {
        <app-notice wrong>We could not read the refused bookings.</app-notice>
        <button type="button" (click)="refused.reload()">Try again</button>
      } @else if (refused.value(); as found) {
        @if (found.bookings.length) {
          @if (found.total > found.bookings.length) {
            <p>Showing the oldest {{ found.bookings.length }} of {{ found.total }}.</p>
          }
          <ul>
            @for (booking of found.bookings; track booking.key) {
              <li>
                <h2>{{ booking.what }}</h2>
                <p class="muted">{{ day(booking.date) }}, {{ amounts(booking) }}</p>
                <p>{{ booking.reason }} {{ booking.action }}</p>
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
  `,
})
export class RefusedBookingsComponent {
  readonly #api = inject(API);
  protected readonly refused = resource({ loader: () => refusedBookings(this.#api) });

  protected day(date: string): string {
    return formatDay(date, 0);
  }

  protected amounts({ amounts }: RefusedBooking): string {
    return amounts.map(({ total, decimals }) => (decimals === null ? `an amount in ${total.currency}` : `${formatFigure(total.amount, decimals)} ${total.currency}`)).join(' and ');
  }
}
