import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { NewYearEndVersion } from '../../../../../libs/api/src/routes.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { ApiError } from '../api.ts';
import { noteFinalThrough } from '../final-year.ts';
import { API, SESSION } from '../services.ts';
import { markYearEndFinal, takeBackYearEndFinal, yearEndVersionExport } from './reports-api.ts';
import { finalProblem, versionToSend, type KeptView } from './year-end-kept-view.ts';

@Component({
  selector: 'app-year-end-final',
  imports: [NoticeComponent, RouterLink],
  template: `
    @let view = kept();
    <h2>Marked final</h2>
    <p>Marking the year final keeps these figures as they are now, so that you can see later what has changed. It does not close the books, and nothing is sent.</p>
    @if (view.unchanged) {
      <p>{{ view.unchanged }}</p>
    }
    @for (list of view.lists; track list.wrong) {
      @if (list.wrong) {
        <app-notice wrong>{{ list.said }}</app-notice>
      } @else {
        <p>{{ list.said }}</p>
      }
      <ul>
        @for (box of list.boxes; track box.box) {
          <li>
            {{ box.said }}
            @if (box.accounts.length) {
              <ul>
                @for (account of box.accounts; track $index) {
                  <li>
                    @if (account.code) {
                      <a routerLink="/reports/account-lines" [queryParams]="linesOf()(account.code)">{{ account.name }}</a>:
                    } @else {
                      {{ account.name }}:
                    }
                    then {{ account.then }}, now {{ account.now }}
                  </li>
                }
              </ul>
            }
          </li>
        }
      </ul>
    }
    @if (view.versions.length) {
      <ul class="versions">
        @for (version of view.versions; track version.id) {
          <li>
            {{ version.said }}{{ version.counts ? ' This is the one compared with.' : '' }} {{ version.takenBack }}
            @if (version.note) {
              <div class="muted">{{ version.note }}</div>
            }
            <div class="acts no-print">
              <a [href]="file(view.to, version.id)" download [attr.aria-label]="'Download CSV as marked final on ' + version.day">Download CSV</a>
              @if (may() && !version.takenBack) {
                <button type="button" class="quiet" [disabled]="busy()" [attr.aria-label]="'Take back the version marked final on ' + version.day" (click)="takeBack(version.id)">Take back</button>
              }
            </div>
          </li>
        }
      </ul>
    }
    @if (may()) {
      @if (view.blocked) {
        <p class="no-print">{{ view.blocked }}</p>
        @if (view.holding.length) {
          <ul class="no-print">
            @for (held of view.holding; track $index) {
              <li>{{ held }}</li>
            }
          </ul>
          @if (view.refused) {
            <p class="no-print"><a routerLink="/overview/refused">Open Refused bookings</a></p>
          }
        }
      } @else {
        <form class="bar no-print" #form (submit)="mark($event, form)">
          <label>
            Note, if you want one
            <input name="note" maxlength="200" />
          </label>
          <button type="submit" [disabled]="busy()">Mark this year final</button>
        </form>
        @for (check of view.failed; track check) {
          <p class="no-print">{{ check }}</p>
        }
      }
    }
    @if (problem()) {
      <app-notice wrong>{{ problem() }}</app-notice>
    }
  `,
  styleUrls: ['./reports.css', './statement-page.css', './year-end.css'],
})
export class YearEndFinalComponent {
  readonly kept = input.required<KeptView>();
  readonly linesOf = input.required<(account: string) => Record<string, string>>();
  readonly changed = output();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  #unsent?: NewYearEndVersion;
  protected readonly may = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && !!now.session.permissions?.includes('reports.year_end.finalise');
  });
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly file = yearEndVersionExport;

  protected mark(event: Event, form: HTMLFormElement): void {
    event.preventDefault();
    const { to } = this.kept();
    const note = String(new FormData(form).get('note') ?? '');
    const asked = versionToSend(this.#unsent, to, note, () => crypto.randomUUID());
    this.#unsent = asked;
    void this.#send(async () => {
      await markYearEndFinal(this.#api, asked);
      this.#unsent = undefined;
    });
  }

  protected takeBack(id: string): void {
    void this.#send(() => takeBackYearEndFinal(this.#api, id));
  }

  async #send(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.problem.set('');
    try {
      await work();
      this.changed.emit();
      void this.#rereadFinal();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.details.some(({ code }) => code === 'id_used')) this.#unsent = undefined;
      this.problem.set(finalProblem(error));
    } finally {
      this.busy.set(false);
    }
  }

  async #rereadFinal(): Promise<void> {
    const now = this.#session.state();
    if (now.kind !== 'signed-in') return;
    const read = await this.#api.session().catch(() => undefined);
    if (read) noteFinalThrough(now.session, read.finalThrough ?? null);
  }
}
