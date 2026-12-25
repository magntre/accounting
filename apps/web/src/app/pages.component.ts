import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-built',
  template: `
    <h1 tabindex="-1">{{ heading() }}</h1>
    <p class="muted">This page is not built yet.</p>
  `,
})
export class NotBuiltComponent {
  readonly heading = input.required<string>();
}

@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  template: `
    <h1 tabindex="-1">Page not found</h1>
    <p><a routerLink="/">Go to the overview</a></p>
  `,
})
export class NotFoundComponent {}
