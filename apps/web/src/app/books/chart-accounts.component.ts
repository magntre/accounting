import { Component, computed, input, signal, type WritableSignal, ElementRef, inject, Injector } from '@angular/core';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { focusRows, moveInRows } from '../../../../../libs/web/src/row-in-hand.ts';
import { journalSession } from '../journals/session.ts';
import { RenameAccountComponent } from './rename-account.component.ts';
import type { Account } from './books-api.ts';
import type { ChartStore } from './chart-state.ts';
import { listCaption, stoppedHeading, stopQuestion, useProblem } from './chart-texts.ts';

@Component({
  selector: 'app-chart-accounts',
  imports: [NoticeComponent, RenameAccountComponent],
  template: `
    @let use = store().using();
    @let may = session.may('accounts.import');
    @for (group of groups(); track group.stopped) {
      @if (group.accounts.length) {
        <details [open]="!group.stopped">
          <summary [class.hidden]="!group.stopped">{{ group.stopped ? stoppedHeading(group.accounts.length) : listCaption(group.accounts.length) }}</summary>
          <table class="rows">
            <caption class="muted" [class.hidden]="group.stopped">{{ group.stopped ? stoppedHeading(group.accounts.length) : listCaption(group.accounts.length) }}</caption>
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
                @if (may) {
                  <th scope="col"><span class="hidden">Use</span></th>
                }
              </tr>
            </thead>
            <tbody (keydown)="move($event, group.held())" (focusin)="hold($event, group.held)">
              @for (account of group.accounts; track account.code; let index = $index; let last = $last) {
                <tr [tabindex]="index === group.held() || (last && index < group.held()) ? 0 : -1">
                  <td class="day">{{ account.code }}</td>
                  <td class="details">{{ account.name }}</td>
                  <td class="type">{{ account.type }}</td>
                  @if (may) {
                    <td class="use">
                      @if (group.stopped) {
                        <button type="button" class="quiet" [attr.aria-label]="'Use again: ' + account.code + ' ' + account.name" (click)="store().setInUse(account.code, true)">Use again</button>
                      } @else if (account.code !== 'OPENING') {
                        <button type="button" class="quiet" [attr.aria-label]="'Rename ' + account.code + ' ' + account.name" [attr.data-rename]="account.code" (click)="renaming.set(account.code)">Rename</button>
                        <button type="button" class="quiet" [attr.aria-label]="'Stop using ' + account.code + ' ' + account.name" [attr.data-stop]="account.code" (click)="store().askStop(account.code)">Stop using</button>
                      }
                    </td>
                  }
                </tr>
                @if (renaming() === account.code) {
                  <tr>
                    <td [attr.colspan]="4">
                      <app-rename-account [account]="account" (saved)="saved(account.code)" (closed)="closed(account.code)" />
                    </td>
                  </tr>
                }
                @if (use.kind !== 'idle' && use.kind !== 'working' && use.code === account.code) {
                  <tr>
                    <td [attr.colspan]="4">
                      @if (use.kind === 'asking') {
                        <app-notice>{{ question(account, use.balances, session.currency()) }}</app-notice>
                        <div class="answers">
                          <button type="button" class="go" (click)="store().setInUse(account.code, false)">Stop using</button>
                          <button type="button" (click)="keep(account.code)">Keep it</button>
                        </div>
                      } @else {
                        <app-notice wrong>{{ problem(use.error) }}</app-notice>
                      }
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </details>
      }
    }
  `,
  styles: `
    summary {
      min-height: var(--control);
      cursor: pointer;
      color: var(--act);
    }
    .hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .type {
      text-transform: capitalize;
    }
    .use {
      text-align: end;
      white-space: nowrap;
    }
    .use button + button {
      margin-inline-start: var(--s4);
    }
    .answers {
      display: flex;
      gap: 0.5rem;
      margin-block-start: 0.5rem;
    }
    details + details {
      margin-block-start: 1rem;
    }
    @media (max-width: 700px) {
      td.details {
        overflow-wrap: break-word;
      }
      .use button {
        display: block;
        margin-inline-start: auto;
      }
      .use button + button {
        margin-inline-start: auto;
      }
    }
  `,
})
export class ChartAccountsComponent {
  readonly store = input.required<ChartStore>();
  readonly accounts = input.required<readonly Account[]>();
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly session = journalSession();
  readonly #held = [signal(0), signal(0)] as const;
  protected readonly renaming = signal<string | undefined>(undefined);
  protected readonly move = moveInRows;
  protected readonly listCaption = listCaption;
  protected readonly stoppedHeading = stoppedHeading;
  protected readonly question = stopQuestion;
  protected readonly problem = useProblem;

  protected readonly groups = computed(() =>
    [false, true].map((stopped) => ({
      stopped,
      held: this.#held[Number(stopped)]!,
      accounts: this.accounts().filter((account) => Boolean(account.stopped) === stopped),
    })),
  );

  protected saved(code: string): void {
    this.closed(code);
    void this.store().refresh();
  }

  protected closed(code: string): void {
    this.renaming.set(undefined);
    this.#focus(`[data-rename="${CSS.escape(code)}"]`);
  }

  protected keep(code: string): void {
    this.store().keep();
    this.#focus(`[data-stop="${CSS.escape(code)}"]`);
  }

  #focus(selector: string): void {
    focusAfterRender(this.#host.nativeElement, selector, this.#injector);
  }

  protected hold(event: FocusEvent, held: WritableSignal<number>): void {
    const row = (event.target as HTMLElement).closest('tr');
    const at = focusRows(event.currentTarget).indexOf(row!);
    if (at >= 0) held.set(at);
  }
}
