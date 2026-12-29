import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { pointsToBank, pointsToBusiness, pointsToChart, pointsToGateways, pointsToOpening, pointsToUnpaid } from './missing-role-texts.ts';

@Component({
  selector: 'app-chart-link',
  imports: [RouterLink],
  styles: 'a + a { margin-inline-start: 1em; }',
  template: `
    @if (points(said())) { <a routerLink="/settings/chart">Open Chart of accounts</a> }
    @if (opening(said())) { <a routerLink="/settings/opening">Open Opening balances</a> }
    @if (unpaid(said())) { <a routerLink="/settings/unpaid">Open Unpaid invoices and bills</a> }
    @if (business(said())) { <a routerLink="/settings/business">Open Your business</a> }
    @if (bank(said())) { <a routerLink="/bank/accounts">Open Bank accounts</a> }
    @if (gateways(said())) {
      @for (one of needed(); track one.gateway + one.currency) {
        <a routerLink="/settings/gateways" [queryParams]="one">Give {{ one.gateway }} an account in {{ one.currency }}</a>
      } @empty {
        <a routerLink="/settings/gateways">Open Payment gateways</a>
      }
    }
  `,
})
export class ChartLinkComponent {
  readonly said = input<string | readonly string[] | null>();
  readonly needed = input<readonly { readonly gateway: string; readonly currency: string }[]>([]);
  protected readonly points = pointsToChart;
  protected readonly opening = pointsToOpening;
  protected readonly unpaid = pointsToUnpaid;
  protected readonly business = pointsToBusiness;
  protected readonly bank = pointsToBank;
  protected readonly gateways = pointsToGateways;
}
