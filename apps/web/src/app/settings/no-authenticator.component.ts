import { Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API } from '../services.ts';
import { authenticator } from './authenticator-api.ts';

@Component({
  selector: 'app-no-authenticator',
  imports: [RouterLink],
  template: `
    @if (read.hasValue() && !read.value().enrolled) {
      <p class="muted">No authenticator yet? <a routerLink="/account">Set one up under Your account</a>{{ ending() }}.</p>
    }
  `,
})
export class NoAuthenticatorComponent {
  readonly ending = input('');
  readonly #api = inject(API);
  protected readonly read = resource({ loader: () => authenticator(this.#api) });
}
