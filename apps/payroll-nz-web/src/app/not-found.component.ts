import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  host: { class: 'sheet' },
  styles: ':host { display: block; }',
  template: `
    <h1 tabindex="-1">Page not found</h1>
    <p><a routerLink="/">Go to the first page</a></p>
  `,
})
export class NotFoundComponent {}
