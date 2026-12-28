import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { bringUpToDate, changedSaid, correctionNote, type Summary } from './runs.ts';

@Component({
  selector: 'app-out-of-date',
  imports: [NoticeComponent, RouterLink],
  template: `
    @for (run of runs(); track run.id) {
      @if (note(run) === 'in_hand') {
        <p>
          <a routerLink="/pay-run" [queryParams]="{ id: run.id }">Pay run of {{ day(run.from) }} to {{ day(run.to) }}</a>.
          {{ said(run.changed) }} A correction is waiting: <a routerLink="/pay-run" [queryParams]="{ id: run.correction }">open it</a>.
        </p>
      } @else {
        <app-notice wrong>
          <a routerLink="/pay-run" [queryParams]="{ id: run.id }">Pay run of {{ day(run.from) }} to {{ day(run.to) }}</a>.
          {{ said(run.changed) }}
          @if (note(run) === 'behind') {
            A correction is waiting: <a routerLink="/pay-run" [queryParams]="{ id: run.correction }">open it</a>.
          } @else {
            {{ bringUpToDate(run.approved) }}
          }
        </app-notice>
      }
    }
  `,
})
export class OutOfDateComponent {
  readonly runs = input.required<
    readonly { id: string; from: string; to: string; approved: boolean; correction: string | null; inCorrection: boolean; changed: Summary['changed'] }[]
  >();
  protected readonly said = changedSaid;
  protected readonly note = correctionNote;
  protected readonly bringUpToDate = bringUpToDate;
  readonly #year = new Date().getFullYear();

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }
}
