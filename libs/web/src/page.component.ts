import { Component, input } from '@angular/core';

@Component({
  selector: 'app-page',
  template: `
    <header class="sheet">
      <ng-content select="app-business-name" />
      <div class="back no-print"><ng-content select="[back]" /></div>
      <div class="first">
        <h1 tabindex="-1">{{ heading() }}</h1>
        <ng-content select="[action]" />
      </div>
      <div class="say"><ng-content select="[say]" /></div>
      <ng-content select="[bar]" />
    </header>
    <div class="sheet body"><ng-content /></div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    @media screen and (min-width: 701px) {
      header.sheet {
        padding-block: var(--s4);
      }
    }
    .back {
      font-size: var(--label);
    }
    .first {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--s3);
      min-height: var(--control);
    }
    h1 {
      margin: 0;
    }
    .say {
      margin-top: var(--s1);
      color: var(--ink-2);
      font-size: var(--label);
    }
    .back:empty,
    .say:empty,
    .body:empty {
      display: none;
    }
    .body {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
  `,
})
export class PageComponent {
  readonly heading = input.required<string>();
}
