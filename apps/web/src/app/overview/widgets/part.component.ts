import { Component, input } from '@angular/core';
import { InTheBankComponent } from './in-the-bank.component.ts';
import { OwedWidgetComponent } from './owed.component.ts';
import { ProfitWidgetComponent } from './profit.component.ts';
import type { Widget } from './registry.ts';
import { WhatWaitsComponent } from './what-waits.component.ts';

@Component({
  selector: 'app-summary-part',
  imports: [WhatWaitsComponent, InTheBankComponent, OwedWidgetComponent, ProfitWidgetComponent],
  template: `
    @switch (part()) {
      @case ('what-waits') {
        <app-what-waits [heading]="heading()" />
      }
      @case ('in-the-bank') {
        <app-in-the-bank [heading]="heading()" />
      }
      @case ('owed-to-you') {
        <app-owed-widget side="receivable" [heading]="heading()" />
      }
      @case ('owed-by-you') {
        <app-owed-widget side="payable" [heading]="heading()" />
      }
      @case ('profit') {
        <app-profit-widget [heading]="heading()" />
      }
    }
  `,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class SummaryPartComponent {
  readonly part = input.required<Widget['id']>();
  readonly heading = input.required<string>();
}
