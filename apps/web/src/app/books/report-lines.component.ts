import { Component, computed, ElementRef, inject, Injector } from '@angular/core';
import { RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { offered, ReportLinesStore, stored, unsettled, without } from './report-lines-state.ts';
import { emptyLabel, labelOf, lineLabel, lineProblem, offerLabel, savedWords, saveLabel, withoutWords } from './report-lines-texts.ts';

@Component({
  selector: 'app-report-lines',
  imports: [NoticeComponent, PageComponent, RouterLink],
  template: `
    @let now = store.shown();
    @let step = store.saving();
    @let picks = store.picks();
    <app-page heading="Report lines">
      <p say class="muted">The line each account is counted on in the profit and loss or balance sheet, and so the IR10 box it fills. Every account needs one chosen, also where the line it is counted in now is right: press Keep there.</p>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          <app-notice wrong>The accounts could not be loaded.</app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          @if (!now.accounts.length) {
            <p class="muted">No accounts yet. <a routerLink="/settings/chart">Import a chart</a> to start.</p>
          } @else {
            @if (!now.banked) {
              <p>There is no bank account yet. <a routerLink="/bank/accounts">Add your bank accounts</a> first: each then counts as bank money without a choice here.</p>
            }
            <p>{{ withoutWords(waiting()) }}</p>
            <form (submit)="save($event)">
              <ul>
                @for (account of now.accounts; track account.code) {
                  <li>
                    <label [for]="'line-' + account.code">
                      {{ account.code }} {{ account.name }} <span class="muted type">{{ account.type }}</span>
                    </label>
                    <select [id]="'line-' + account.code" [disabled]="!session.may('reports.lines.update') || step.kind === 'saving'" (change)="store.pick(account.code, chosen.value)" #chosen>
                      <option value="" [selected]="(picks.get(account.code) ?? stored(account)) === ''">{{ emptyLabel(account, now.lines) }}</option>
                      @for (line of now.lines; track line.key) {
                        @if (line.type === account.type) {
                          <option [value]="line.key" [selected]="(picks.get(account.code) ?? stored(account)) === line.key">{{ lineLabel(line) }}</option>
                        }
                      }
                    </select>
                    @if (without(account) && !picks.has(account.code)) {
                      <span class="muted why">Counted in {{ labelOf(now.lines, account.line) }} until you choose</span>
                    } @else if (account.fromName && !picks.has(account.code)) {
                      <span class="muted why">Taken from its name</span>
                    }
                    @let offer = offered(account);
                    @if (session.may('reports.lines.update') && offer && !picks.has(account.code)) {
                      <button type="button" class="quiet act" [disabled]="step.kind === 'saving'" (keydown.enter)="once($event)" (click)="accept($event, account.code, offer.line)">{{ offerLabel(account, offer, now.lines) }}</button>
                    }
                    @if (picks.has(account.code)) {
                      <span class="muted act">Not saved yet</span>
                    }
                  </li>
                }
              </ul>
              @if (session.may('reports.lines.update')) {
                <div class="actions">
                  @if (step.kind === 'failed') {
                    <app-notice wrong>{{ problem(step.code, step.error) }}</app-notice>
                  }
                  <p class="outcome muted" role="status" tabindex="-1">
                    @if (step.kind === 'saving') {
                      Saving…
                    } @else if (step.kind === 'saved') {
                      {{ savedWords(step.count) }}
                    }
                  </p>
                  <button type="submit" class="go" [disabled]="!picks.size || step.kind === 'saving'">{{ saveLabel(picks.size) }}</button>
                </div>
              }
            </form>
          }
        }
      }
    </app-page>
  `,
  styles: `
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: grid;
      gap: var(--s1) var(--s4);
      grid-template-columns: minmax(0, 1fr) minmax(0, 24rem) minmax(0, 18rem);
      align-content: start;
      align-items: start;
      padding-block: var(--s2);
      border-bottom: 1px solid var(--line);
    }
    label {
      display: block;
      font-size: var(--body);
      color: var(--ink);
    }
    select {
      grid-area: 1 / 2 / span 2;
      width: 100%;
    }
    .why {
      grid-area: 2 / 1;
    }
    .act {
      grid-area: 1 / 3 / span 2;
      justify-self: start;
    }
    select,
    li button {
      scroll-margin-bottom: 5rem;
    }
    .type {
      text-transform: capitalize;
    }
    .actions {
      position: sticky;
      bottom: 0;
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
      align-items: center;
      justify-content: flex-end;
      padding-block: var(--s3);
      background: var(--face);
    }
    p {
      margin: 0;
    }
    form {
      margin-top: var(--s3);
    }
    @media (max-width: 900px) {
      li {
        grid-template-columns: minmax(0, 1fr) minmax(0, 24rem);
      }
      .act {
        grid-area: 2 / 2;
      }
    }
    @media (max-width: 700px) {
      li {
        grid-template-columns: minmax(0, 1fr);
      }
      select,
      .why,
      .act {
        grid-area: auto;
      }
    }
  `,
})
export class ReportLinesComponent {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new ReportLinesStore(inject(API));
  protected readonly session = journalSession();
  protected readonly waiting = computed(() => {
    const now = this.store.shown();
    return now.kind === 'ready' ? now.accounts.filter(unsettled).length : 0;
  });
  protected readonly stored = stored;
  protected readonly without = without;
  protected readonly offered = offered;
  protected readonly offerLabel = offerLabel;
  protected readonly emptyLabel = emptyLabel;
  protected readonly labelOf = labelOf;
  protected readonly lineLabel = lineLabel;
  protected readonly withoutWords = withoutWords;
  protected readonly saveLabel = saveLabel;
  protected readonly savedWords = savedWords;
  protected readonly problem = lineProblem;

  constructor() {
    void this.store.load();
  }

  mayLeave(): boolean {
    return !this.store.picks().size || confirm('The lines you picked are not saved. Leave without saving them?');
  }

  protected once(event: Event): void {
    if ((event as KeyboardEvent).repeat) event.preventDefault();
  }

  protected accept(event: Event, code: string, line: string): void {
    const row = (event.target as HTMLElement).closest('li')!;
    const next = row.nextElementSibling;
    (next?.querySelector('button') ?? (next ?? row).querySelector('select'))?.focus();
    this.store.pick(code, line);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    await this.store.save();
    focusAfterRender(this.#host.nativeElement, '.outcome', this.#injector);
  }
}
