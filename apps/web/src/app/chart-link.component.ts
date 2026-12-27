import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { pointsToChart, pointsToOpening } from './missing-role-texts.ts';

@Component({
  selector: 'app-chart-link',
  imports: [RouterLink],
  template: `
    @if (points(said())) { <a routerLink="/settings/chart">Open Chart of accounts</a> }
    @if (opening(said())) { <a routerLink="/settings/opening">Open Opening balances</a> }
  `,
})
export class ChartLinkComponent {
  readonly said = input<string | readonly string[] | null>();
  protected readonly points = pointsToChart;
  protected readonly opening = pointsToOpening;
}
