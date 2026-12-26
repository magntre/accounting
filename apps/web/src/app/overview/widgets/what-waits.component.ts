import { Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { today } from '../../reports/report-texts.ts';
import { API, SESSION } from '../../services.ts';
import { menuFigures } from '../figures-api.ts';
import { waitingRows } from '../waiting.ts';
import { WidgetFrameComponent } from './frame.component.ts';

@Component({
  selector: 'app-what-waits',
  imports: [RouterLink, WidgetFrameComponent],
  template: `
    <app-widget-frame key="what-waits" [heading]="heading()" what="what waits" [loading]="waits.isLoading()" [failed]="!!waits.error()" (again)="waits.reload()">
      @if (waits.hasValue() && waits.value().length) {
        <ul aria-labelledby="what-waits-heading">
          @for (row of waits.value(); track row.label) {
            <li [class.late]="row.late">
              <div>
                @if (row.path) {
                  <a [routerLink]="row.path" [queryParams]="row.account ? { account: row.account } : null">{{ row.label }}</a>
                } @else {
                  <span>{{ row.label }}</span>
                }
                <span class="detail">
                  @for (part of row.parts; track part.account; let last = $last) {
                    <a routerLink="/bank/lines" [queryParams]="{ account: part.account }">{{ part.text }}</a>{{ last ? '' : ', ' }}
                  } @empty {
                    {{ row.detail }}
                  }
                </span>
              </div>
              <span class="count">{{ row.count }}</span>
            </li>
          }
        </ul>
      } @else {
        <p>Nothing is waiting.</p>
      }
    </app-widget-frame>
  `,
  styleUrl: './rows.css',
  styles: `
    :host {
      display: grid;
    }
    .late .detail {
      color: var(--late);
    }
  `,
})
export class WhatWaitsComponent {
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly heading = input.required<string>();
  protected readonly waits = resource({
    loader: async () => {
      const state = await this.#session.load();
      if (state.kind !== 'signed-in') return [];
      return waitingRows(await menuFigures(this.#api), today(state.session.timeZone));
    },
  });
}
