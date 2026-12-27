import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { journalSession } from '../journals/session.ts';

@Component({
  selector: 'app-rate-link',
  imports: [RouterLink],
  template: `
    @if (session.may('rates.read')) {
      @for (currency of currencies(); track currency) {
        <p><a routerLink="/settings/rates" [queryParams]="{ currency, date: date() }">Add the {{ currency }} rate</a></p>
      } @empty {
        <p><a routerLink="/settings/rates">Open Exchange rates</a></p>
      }
    } @else {
      <p class="muted">An owner adds rates in Settings, Exchange rates.</p>
    }
  `,
})
export class RateLinkComponent {
  readonly currencies = input<readonly string[]>([]);
  readonly date = input<string>();
  protected readonly session = journalSession();
}
