import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { API } from '../services.ts';
import { journals, type Journal } from './journals-api.ts';
import { problems, stateWords, total } from './journals-texts.ts';
import { journalSession } from './session.ts';

@Component({
  selector: 'app-journals',
  imports: [NoticeComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="Journals">
      @if (session.may('journals.book')) {
        <a action class="write" routerLink="new">Write a journal</a>
      }
      <p say>Entries made by hand, newest first. Choose one to see its lines or undo it.</p>
      @if (list(); as all) {
        @if (all.length) {
          <table class="rows" aria-label="Journals">
            <thead>
              <tr>
                <th scope="col" class="wide">Date</th>
                <th scope="col">Reason</th>
                <th scope="col" class="amount">Total {{ session.currency() }}</th>
                <th scope="col" class="wide">State</th>
              </tr>
            </thead>
            <tbody>
              @for (journal of all; track journal.id) {
                @let state = stateWords(journal);
                <tr>
                  <td class="day wide">{{ day(journal.date) }}</td>
                  <td class="details">
                    <a [routerLink]="[journal.id]">{{ journal.reason }}</a>
                    <span class="muted by">by {{ journal.writtenBy }}</span>
                    <span class="small muted">{{ day(journal.date) }}</span>
                    <span class="small" [class.wrong]="state.wrong">{{ state.words }}</span>
                  </td>
                  <td class="amount">{{ sum(journal) }}</td>
                  <td class="wide" [class.wrong]="state.wrong"><span class="state">{{ state.words }}</span></td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p>No journals yet.</p>
        }
      }
      @if (loading()) {
        <p class="muted" role="status">Loading journals…</p>
      } @else if (failed().length) {
        <app-notice wrong>{{ failed().join(' ') }}</app-notice>
        <button type="button" (click)="load()">Try again</button>
      } @else if (next()) {
        <button type="button" (click)="load()">Show more</button>
      }
    </app-page>
  `,
  styles: `
    .details > span {
      display: block;
      font-weight: 400;
    }
    @media (min-width: 701px) {
      .small {
        display: none !important;
      }
      .state {
        display: block;
        min-width: 14em;
      }
    }
    @media (max-width: 700px) {
      .wide {
        display: none;
      }
    }
    .wrong {
      color: var(--late);
    }
  `,
})
export class JournalsComponent {
  readonly #api = inject(API);
  protected readonly session = journalSession();
  protected readonly stateWords = stateWords;
  protected readonly list = signal<readonly Journal[] | null>(null);
  protected readonly next = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly failed = signal<string[]>([]);

  readonly #year = computed(() => Number(this.session.today().slice(0, 4)));

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set([]);
    try {
      const page = await journals(this.#api, this.next());
      this.list.update((all) => [...(all ?? []), ...page.journals]);
      this.next.set(page.next);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.failed.set(problems(error, 'read'));
    } finally {
      this.loading.set(false);
    }
  }

  protected day(date: string): string {
    return formatDay(date, this.#year());
  }

  protected sum(journal: Journal): string {
    return total(journal, this.session.decimals());
  }
}
