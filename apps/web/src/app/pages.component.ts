import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PageComponent } from '../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-not-found',
  imports: [RouterLink, PageComponent],
  template: `
    <app-page heading="Page not found">
      <p><a routerLink="/">Go to the overview</a></p>
    </app-page>
  `,
})
export class NotFoundComponent {}
