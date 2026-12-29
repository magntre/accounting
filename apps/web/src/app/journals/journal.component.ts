import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { clock, formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { API } from '../services.ts';
import { today } from '../reports/report-texts.ts';
import { giveBack } from './journal-draft.ts';
import { checkUndo, choices, journal, undoJournal, type Moved } from './journals-api.ts';
import { problems, stateWords, undoRefused, writeAgain } from './journals-texts.ts';
import { movedWords } from '../moved-words.ts';
import { lookAgain } from '../look-again.ts';
import { journalSession } from './session.ts';
import { UnlockComponent } from './unlock.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-journal',
  imports: [FinalYearComponent, NoticeComponent, PageComponent, RouterLink, UnlockComponent, ChartLinkComponent],
  template: `
    @let shown = found.hasValue() ? found.value() : null;
    <app-page [heading]="shown?.journal?.reason ?? 'Journal'">
      <a back routerLink="/settings/journals"><span aria-hidden="true">‹</span> Journals</a>
      <p say>
        @if (shown) {
          @let state = stateWords(shown.journal);
          Dated {{ day(shown.journal.date) }}. Written by {{ shown.journal.writtenBy }} on {{ moment(shown.journal.writtenAt) }}.
          <span [class.wrong]="state.wrong">{{ state.words }}.</span>
        }
      </p>
      @if (found.isLoading() && !shown) {
        <p class="muted" role="status">Loading…</p>
      } @else if (found.error()) {
        <app-notice wrong>{{ loadProblem() }}</app-notice>
        <button type="button" (click)="found.reload()">Try again</button>
      } @else if (shown) {
        @if (shown.journal.state === 'refused' && session.may('journals.book')) {
          <app-notice wrong>
            It is not in the books. <a routerLink="/settings/journals/new" [queryParams]="{ from: shown.journal.id }">{{ writeAgain(shown.journal.refusal) }}</a>; its lines are filled in.
          </app-notice>
        }
        @if (shown.journal.undoRefusal !== null) {
          <app-notice wrong>{{ undoRefused(shown.journal.undoRefusal) }}</app-notice>
        }
        @if (shown.journal.state === 'pending' || shown.journal.undo === 'pending') {
          <button type="button" (click)="found.reload()">Look again</button>
        }
        <table class="rows" aria-label="Lines">
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col" class="amount">Debit</th>
              <th scope="col" class="amount">Credit</th>
            </tr>
          </thead>
          <tbody>
            @for (line of written(); track $index) {
              <tr>
                <td class="details">
                  {{ line.account }}
                  <span class="muted code">{{ line.code }}</span>
                </td>
                <td class="amount">{{ line.debit }}</td>
                <td class="amount">{{ line.credit }}</td>
              </tr>
            }
          </tbody>
        </table>
        @if (shown.journal.lines.length !== shown.written.length) {
          <table class="rows">
            <caption>As booked, with GST on its own line</caption>
            <tbody>
              @for (line of shown.journal.lines; track $index) {
                <tr>
                  <td class="details">{{ line.code }} {{ line.name }}</td>
                  <td class="amount">{{ line.side === 'debit' ? figure(line.amount.amount) : '' }}</td>
                  <td class="amount">{{ line.side === 'credit' ? figure(line.amount.amount) : '' }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
        @if (shown.journal.state === 'booked' && session.may('journals.book')) {
          <p><a routerLink="/settings/journals/new" [queryParams]="{ from: shown.journal.id }">Copy into a new journal</a></p>
        }
        @if (shown.journal.state === 'booked' && !shown.journal.undo && !found.isLoading() && session.may('journals.undo')) {
          @if (asking()) {
            <section aria-label="Undo this journal">
              <p>Undoing books a reversal of this journal. Both stay in the books.</p>
              <app-final-year [date]="moved()?.bookedOn ?? shown.journal.date" />
              <app-unlock #lock (opened)="focus('button.go.undo')" />
              @if (moved(); as late) {
                <app-notice>
                  @for (words of movedWords(late); track $index) {
                    <span>{{ words }}</span>
                  }
                </app-notice>
              }
              <div class="actions">
                @if (lock.unlocked()) {
                  <button type="button" class="go undo" [disabled]="undoing()" (click)="undo(shown.journal.id)">{{ moved() ? 'Undo, booked on ' + day(moved()!.bookedOn) : 'Undo journal' }}</button>
                }
                <button type="button" class="keep" (click)="keep()">Keep it</button>
              </div>
            </section>
          } @else {
            <button type="button" (click)="asking.set(true)">Undo this journal</button>
          }
        }
        @if (failed().length) {
          <app-notice wrong>{{ failed().join(' ') }} <app-chart-link [said]="failed()" /></app-notice>
        }
      }
    </app-page>
  `,
  styles: `
    .code {
      display: block;
      font-weight: 400;
    }
    .wrong {
      color: var(--late);
    }
    section {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    app-notice span {
      display: block;
    }
    .actions {
      display: flex;
      gap: var(--s3);
    }
  `,
})
export class JournalComponent {
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  private readonly unlock = viewChild(UnlockComponent);
  protected readonly session = journalSession();
  protected readonly writeAgain = writeAgain;
  protected readonly stateWords = stateWords;
  protected readonly undoRefused = undoRefused;
  protected readonly asking = signal(false);
  protected readonly undoing = signal(false);
  protected readonly movedWords = movedWords;
  protected readonly moved = linkedSignal<string, Moved | undefined>({ source: () => this.id(), computation: () => undefined });
  protected readonly failed = signal<string[]>([]);
  protected readonly found = resource({
    params: () => this.id(),
    loader: async ({ params }) => {
      const detail = await journal(this.#api, params);
      const named = await choices(this.#api, detail.journal.date);
      return { ...detail, named };
    },
  });
  protected readonly written = computed(() => {
    if (!this.found.hasValue()) return [];
    const { journal, written, named } = this.found.value();
    const names = new Map([...named.accounts, ...journal.lines].map(({ code, name }) => [code, name]));
    return written.map(({ account, side, amount, tax }) => {
      const name = names.get(account);
      return {
        account: name ? `${account} ${name}` : account,
        code: tax ? ([...named.taxCodes, giveBack].find(({ code }) => code === tax)?.label ?? tax) : '',
        debit: side === 'debit' ? this.figure(amount.amount) : '',
        credit: side === 'credit' ? this.figure(amount.amount) : '',
      };
    });
  });

  constructor() {
    lookAgain(
      () => (this.found.isLoading() || !this.found.hasValue() ? undefined : this.found.value().journal.state === 'pending' || this.found.value().journal.undo === 'pending'),
      () => this.found.reload(),
    );
  }

  protected loadProblem(): string {
    const error = this.found.error();
    const cause = error instanceof ApiError ? error : error?.cause;
    if (cause instanceof ApiError && cause.status === 404) return 'There is no such journal.';
    return cause instanceof ApiError ? problems(cause, 'read').join(' ') : 'This could not be loaded.';
  }

  protected day(date: string): string {
    return formatDay(date, 0);
  }

  protected moment(instant: string): string {
    const timeZone = this.session.timeZone();
    return `${this.day(today(timeZone, new Date(instant)))} at ${clock(instant, timeZone)}`;
  }

  protected figure(amount: string): string {
    return formatFigure(amount, this.session.decimals());
  }

  protected keep(): void {
    this.asking.set(false);
    this.moved.set(undefined);
  }

  protected async undo(id: string): Promise<void> {
    if (this.undoing()) return;
    this.undoing.set(true);
    this.failed.set([]);
    try {
      if (!this.moved()) {
        const late = await checkUndo(this.#api, id);
        if (late) {
          this.moved.set(late);
          this.focus('button.keep');
          return;
        }
      }
      await undoJournal(this.#api, id, this.moved()?.bookedOn);
      this.keep();
      this.found.reload();
      this.focus('h1');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.code === 'locked') {
        await this.unlock()?.refresh();
        this.focus('app-unlock input');
        return;
      }
      if (!error.retryable) this.moved.set(undefined);
      this.failed.set(problems(error, 'undo'));
    } finally {
      this.undoing.set(false);
    }
  }

  protected focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
