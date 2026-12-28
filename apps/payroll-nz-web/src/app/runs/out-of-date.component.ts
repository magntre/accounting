import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { bringUpToDate, changedSaid, type Summary } from './runs.ts';

@Component({
  selector: 'app-out-of-date',
  imports: [NoticeComponent, RouterLink],
  template: `
    @for (run of runs(); track run.id) {
      <app-notice wrong>
        <a routerLink="/pay-run" [queryParams]="{ id: run.id }">Pay run of {{ day(run.from) }} to {{ day(run.to) }}</a>.
        {{ said(run.changed) }} {{ bringUpToDate(run.approved) }}
      </app-notice>
    }
  `,
})
export class OutOfDateComponent {
  readonly runs = input.required<readonly { id: string; from: string; to: string; approved: boolean; changed: Summary['changed'] }[]>();
  protected readonly said = changedSaid;
  protected readonly bringUpToDate = bringUpToDate;
  readonly #year = new Date().getFullYear();

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
