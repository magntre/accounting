import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { pointsToBank, pointsToChart, pointsToGateways, pointsToOpening, pointsToUnpaid } from './missing-role-texts.ts';

@Component({
  selector: 'app-chart-link',
  imports: [RouterLink],
  template: `
    @if (points(said())) { <a routerLink="/settings/chart">Open Chart of accounts</a> }
    @if (opening(said())) { <a routerLink="/settings/opening">Open Opening balances</a> }
    @if (unpaid(said())) { <a routerLink="/settings/unpaid">Open Unpaid invoices and bills</a> }
    @if (bank(said())) { <a routerLink="/bank/accounts">Open Bank accounts</a> }
    @if (gateways(said())) { <a routerLink="/settings/gateways">Open Payment gateways</a> }
  `,
})
export class ChartLinkComponent {
  readonly said = input<string | readonly string[] | null>();
  protected readonly points = pointsToChart;
  protected readonly opening = pointsToOpening;
  protected readonly unpaid = pointsToUnpaid;
  protected readonly bank = pointsToBank;
  protected readonly gateways = pointsToGateways;
}
