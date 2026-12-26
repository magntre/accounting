import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-home',
  template: `
    <h1 tabindex="-1">Payroll</h1>
    <p>Hours, leave and pay runs have no pages yet.</p>
  `,
})
export class HomeComponent {}

@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  template: `
    <h1 tabindex="-1">Page not found</h1>
    <p><a routerLink="/">Go to the first page</a></p>
  `,
})
export class NotFoundComponent {}
