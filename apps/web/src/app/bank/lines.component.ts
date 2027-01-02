import { Location, NgTemplateOutlet } from '@angular/common';
import { afterNextRender, Component, ElementRef, inject, Injector, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { formatAmount, formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { lookAgain } from '../look-again.ts';
import { API } from '../services.ts';
import { BookedStore, bookedAmount, bookedWord } from './booked-state.ts';
import { CodedComponent } from './coded.component.ts';
import { EntryComponent } from './entry.component.ts';
import { HeldComponent } from './held.component.ts';
import { LeaveOutComponent } from './leave-out.component.ts';
import { LineFilesComponent } from './line-files.component.ts';
import { codable, LinesStore, nextToCode } from './lines-state.ts';
import { WaitingTransfersComponent } from './waiting-transfers.component.ts';
import type { BankLine } from './bank-api.ts';
import { rowInHand } from '../../../../../libs/web/src/row-in-hand.ts';
import type { Line, Made, Typed } from './entry-state.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ANNOUNCER, found } from '../../../../../libs/web/src/announcer.ts';

@Component({
  selector: 'app-bank-lines',
  imports: [CodedComponent, EntryComponent, HeldComponent, LeaveOutComponent, LineFilesComponent, NgTemplateOutlet, NoticeComponent, RouterLink, PageComponent, WaitingTransfersComponent],
  template: `
    @let now = store.state();
    <app-page heading="Lines to code">
      <a action routerLink="/bank/imports">Take in a bank file</a>
      @if (now.kind !== 'failed') {
        <div bar class="bar">
        @if (now.kind === 'ready' && now.accounts.length > 1) {
          <label>
            Bank account
            <select #account (change)="choose(account.value)">
              @for (each of now.accounts; track each.id) {
                <option [value]="each.id" [selected]="each.id === now.account?.id">{{ each.label }}</option>
              }
            </select>
          </label>
        }
          <label class="check">
            <input #only type="checkbox" [checked]="store.onlyOpen()" (change)="showOnlyOpen(only.checked)" />
            Only lines still to code
          </label>
          <span class="count">
            @if (now.kind === 'ready' && now.open !== null) {
              {{ counted(now.open, now.held) }}
            }
          </span>
        </div>
      }
      @if (notice()) {
        <app-notice>{{ notice() }}</app-notice>
      }
      <app-waiting-transfers [changed]="moves()" />
      <ng-template #said>
        @if (last.last(); as made) {
          {{ word(made) }}: <a [routerLink]="[]" [queryParams]="{ account: made.account, line: made.line, show: 'all' }" (click)="openBooked($event)">{{ made.payee }}</a>, {{ made.amount }}, to {{ made.to }}.
        }
      </ng-template>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading lines…</p>
        }
        @case ('failed') {
          <app-notice wrong>
            The lines could not be loaded. Nothing was changed.
            @if (now.error.requestId) {
              Reference: {{ now.error.requestId }}
            }
          </app-notice>
          <p><button type="button" (click)="load()">Try again</button></p>
        }
        @case ('ready') {
          @if (!now.account) {
            <p>There is no bank account yet. <a routerLink="/bank/accounts">Add a bank account</a></p>
          } @else if (!now.lines.length && store.onlyOpen()) {
            @if (last.last()) {
              <p class="muted said"><ng-container [ngTemplateOutlet]="said" /></p>
            }
            <p>
              Nothing left to code in {{ now.account.label }}.
              @if (now.elsewhere; as other) {
                <a [routerLink]="[]" [queryParams]="{ account: other.id }" queryParamsHandling="merge" (click)="follow($event, other.id)">{{ other.label }}</a> has {{ other.toCode }} {{ other.toCode === 1 ? 'line' : 'lines' }} to code.
              }
            </p>
          } @else if (!now.lines.length) {
            <p>No lines in {{ now.account.label }} yet. <a routerLink="/bank/imports">Take in a bank file</a> to start.</p>
          } @else {
            @if (now.newer) {
              <p><button type="button" (click)="newest()">Show the newest lines</button></p>
            }
            <p class="muted said hint">
              @if (last.last()) {
                <ng-container [ngTemplateOutlet]="said" />
              } @else {
                {{ store.onlyOpen() ? (now.held ? 'Choose a line to code it, or a held one to say what it is.' : 'Choose a line to code it.') : 'Choose a line to code it, a coded one to take it back, a held one to say what it is, or a left-out one to put it back.' }}
              }
            </p>
            <table class="rows">
              <caption class="muted">{{ now.account.label }}, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Details</th>
                  <th scope="col" class="amount">Amount</th>
                </tr>
              </thead>
              <tbody data-section="bank" (keydown)="move($event)" (focusin)="hold($event)">
                @for (line of now.lines; track line.id; let index = $index) {
                  <tr class="line" [class.asked]="line.id === now.asked" [attr.data-line]="line.id" [tabindex]="index === held() ? 0 : -1" (click)="toggle(line)">
                    <td class="day">{{ day(line.date) }}</td>
                    <td class="details">
                      {{ line.description }}
                      @if (line.id === now.asked) {
                        <span class="muted">The line you followed</span>
                      }
                      @if (line.excluded !== null) {
                        <span class="muted">Left out: {{ line.excluded }}</span>
                      }
                      @switch (line.coding?.state) {
                        @case ('booked') {
                          <span class="muted">Coded</span>
                        }
                        @case ('pending') {
                          <span class="muted">Coded, on its way to the ledger</span>
                        }
                        @case ('conflicted') {
                          <span class="refused">Coding not booked: the ledger already holds a different booking</span>
                        }
                      }
                      @if (line.gone) {
                        <span class="refused">Gone at the bank</span>
                      }
                      @if (line.changed) {
                        <span class="refused">Changed at the bank</span>
                      }
                      @if (line.coding?.late) {
                        <span class="muted">Dated before money already taken out of the foreign currency account</span>
                      }
                      @if (codable(line) && open() !== line.id && typed.has(line.id)) {
                        <span class="muted">Started, not booked</span>
                      }
                      @if (line.held) {
                        <span class="muted">Held as a possible duplicate, not counted</span>
                      }
                    </td>
                    <td class="amount" [class.muted]="line.excluded !== null || line.held">{{ amount(line.amount.amount, now.account.decimals) }}</td>
                  </tr>
                  @if (open() === line.id) {
                    <tr class="entry">
                      <td colspan="3">
                        <div class="with-files">
                          <div>
                            @if (line.gone && !line.coding) {
                              <p>The bank no longer lists this line. There is nothing to do.</p>
                              @if (line.excluded !== null) {
                                <app-leave-out [line]="line" [marked]="marked" [gone]="gone" (closed)="close(line.id)" (keydown.escape)="close(line.id)" />
                              }
                            } @else if (line.held) {
                              <app-held [line]="line" [decimals]="now.account.decimals" [decided]="decided" [gone]="gone" (closed)="close(line.id)" (keydown.escape)="close(line.id)" />
                            } @else if (line.coding) {
                              <app-coded [line]="entryLine(line, now.account.decimals)" [reopened]="reopened" (closed)="close(line.id)" (keydown.escape)="close(line.id)" />
                            } @else {
                              @if (line.excluded === null) {
                                <app-entry #entry [line]="entryLine(line, now.account.decimals)" [takeFocus]="unasked() !== line.id" [typed]="typed" [booked]="booked" [gone]="gone" (closed)="close(line.id)" (keydown.escape)="close(line.id)">
                                  <app-line-files [line]="line.id" [date]="line.date" (attached)="entry.next()" />
                                </app-entry>
                              }
                              <app-leave-out [line]="line" [marked]="marked" [gone]="gone" (closed)="close(line.id)" (keydown.escape)="close(line.id)" />
                            }
                          </div>
                          @if (line.held || line.coding || line.excluded !== null) {
                            <app-line-files [line]="line.id" [date]="line.date" (keydown.escape)="close(line.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
            @if (now.older !== 'idle' && now.older !== 'loading') {
              <app-notice wrong>
                Older lines could not be loaded. Try again.
                @if (now.older.requestId) {
                  Reference: {{ now.older.requestId }}
                }
              </app-notice>
            }
            @if (now.next !== null) {
              <p><button type="button" [disabled]="now.older === 'loading'" (click)="older(now.lines.length)">Show older lines</button></p>
            }
          }
        }
      }
    </app-page>
  `,
  styles: `
    .with-files {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: var(--s3) var(--s6);
    }
    .with-files > div {
      flex: 3 1 24rem;
      min-width: 0;
    }
    app-entry app-line-files {
      grid-column: 1;
    }
    app-entry app-line-files:empty {
      display: none;
    }
    @media (min-width: 900px) {
      app-entry app-line-files.beside {
        grid-column: 2;
        grid-row: 1 / span 2;
        align-content: flex-start;
      }
    }
    .said {
      overflow-wrap: anywhere;
    }
    @media (max-width: 700px) {
      .hint {
        min-height: 2lh;
      }
    }
    .refused {
      color: var(--late);
    }
    tr.line {
      cursor: pointer;
    }
    tr.asked td {
      background: var(--section-pale);
    }
    tr.asked td:first-child {
      box-shadow: inset var(--mark) 0 0 var(--section);
    }
    .details span {
      display: block;
      font-weight: 400;
    }
  `,
})
export class BankLinesComponent {
  readonly #location = inject(Location);
  readonly #query = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly store = new LinesStore(inject(API), this.#query.get('show') !== 'all', this.#query.get('account'), this.#query.get('line'));
  protected readonly open = signal('');
  protected readonly held = signal(0);
  protected readonly unasked = signal('');
  protected readonly notice = signal('');
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #announcer = inject(ANNOUNCER);
  readonly #year = new Date().getFullYear();
  readonly #entries = new WeakMap<BankLine, Line>();
  protected readonly typed = new Map<string, Typed>();
  protected readonly amount = formatAmount;
  protected readonly last = new BookedStore(inject(API));
  protected readonly word = bookedWord;
  readonly #looked = signal(0);

  constructor() {
    lookAgain(() => this.last.last()?.state === 'pending', () => void this.#look(), this.#looked);
    this.load();
  }

  protected openBooked(event: MouseEvent): void {
    const made = this.last.last();
    const now = this.store.state();
    if (!made || now.kind !== 'ready' || event.ctrlKey || event.metaKey || event.shiftKey) return;
    this.notice.set('');
    this.unasked.set('');
    const index = now.account?.id === made.account ? now.lines.findIndex((line) => line.id === made.line) : -1;
    if (index >= 0) return this.#openAt(made.line, index);
    this.open.set('');
    void this.store.find(made.account, made.line).then(() => {
      this.#tally();
      this.#point();
      const found = this.store.state();
      if (found.kind === 'ready' && found.asked === made.line) this.open.set(made.line);
    });
  }

  #openAt(id: string, index: number): void {
    this.held.set(index);
    this.open.set(id);
    this.#focus(`tr[data-line="${CSS.escape(id)}"]`);
  }

  async #look(): Promise<void> {
    const before = this.last.last()?.state;
    await this.last.look();
    const made = this.last.last();
    if (made && made.state !== before) this.#say();
  }

  #say(): void {
    const made = this.last.last();
    if (made) this.#announcer.say(`${bookedWord(made)}: ${made.payee}, ${made.amount}, to ${made.to}.`);
  }

  #remember(id: string, made: Made): void {
    const now = this.store.state();
    const line = now.kind === 'ready' ? now.lines.find((each) => each.id === id) : undefined;
    if (now.kind !== 'ready' || !now.account || !line) return;
    this.#looked.set(0);
    this.last.made({ ...made, line: id, account: now.account.id, amount: bookedAmount(line.amount.amount, now.account.decimals) });
    this.#say();
  }

  protected load(): void {
    void this.store.load().then(() => {
      this.#tally();
      this.#point();
    });
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }

  protected counted(open: number, held: number | null): string {
    const toCode = `${open} ${open === 1 ? 'line' : 'lines'} to code`;
    return held ? `${toCode}, ${held} held ${held === 1 ? 'line waits' : 'lines wait'} for a decision` : toCode;
  }

  protected newest(): void {
    this.held.set(0);
    this.open.set('');
    this.#again();
  }

  #point(): void {
    const now = this.store.state();
    if (now.kind !== 'ready') return;
    if (now.lost) this.notice.set('That line is not in this list any more. The newest lines are shown.');
    const index = now.lines.findIndex((line) => line.id === now.asked);
    if (index < 0) return;
    this.held.set(index);
    this.#focus(`tr[data-line="${CSS.escape(now.asked)}"]`);
  }

  protected choose(id: string): void {
    this.notice.set('');
    this.held.set(0);
    this.open.set('');
    void this.store.choose(id).then(() => {
      this.#tally();
      this.#focus('select');
    });
  }

  protected follow(event: MouseEvent, id: string): void {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) this.choose(id);
  }

  protected showOnlyOpen(only: boolean): void {
    this.notice.set('');
    this.held.set(0);
    this.open.set('');
    this.#location.replaceState(this.#location.path().split('?')[0]!, only ? '' : 'show=all');
    void this.store.showOnlyOpen(only).then(() => {
      const now = this.store.state();
      if (now.kind === 'ready' && now.lines.length && this.store.onlyOpen() === only) this.#announcer.say(found(now.lines.length, now.older !== null, 'line', 'lines'));
      this.#focus('input[type="checkbox"]');
    });
  }

  protected async older(shown: number): Promise<void> {
    await this.store.older();
    const now = this.store.state();
    if (now.kind === 'ready' && now.lines.length > shown) this.held.set(shown);
    if (now.kind === 'ready' && now.lines.length > shown) this.#focus('tbody tr[tabindex="0"]');
  }

  protected hold(event: FocusEvent): void {
    const row = (event.target as HTMLElement).closest<HTMLElement>('tr.line');
    if (row) this.held.set(this.#rows(row.parentElement!).indexOf(row));
  }

  protected move(event: KeyboardEvent): void {
    const row = event.target as HTMLElement;
    if (!row.matches('tr.line')) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      row.click();
      return;
    }
    const rows = this.#rows(row.parentElement!);
    const next = rowInHand(event.key, this.held(), rows.length);
    if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    rows[next]?.focus();
  }

  protected readonly codable = codable;

  protected toggle(line: BankLine): void {
    this.notice.set('');
    this.unasked.set('');
    this.open.update((open) => (open === line.id ? '' : line.id));
  }

  protected entryLine(line: BankLine, decimals: number): Line {
    let entry = this.#entries.get(line);
    if (!entry) this.#entries.set(line, (entry = { id: line.id, amount: BigInt(line.amount.amount), currency: line.amount.currency, decimals, text: line.description, date: line.date }));
    return entry;
  }

  protected close(id: string): void {
    this.open.set('');
    this.#focus(`tr[data-line="${CSS.escape(id)}"]`);
  }

  protected readonly moves = signal(0);

  protected readonly booked = (id: string, made: Made): void => {
    this.#remember(id, made);
    this.moves.update((count) => count + 1);
    this.notice.set('');
    this.#leave(id);
  };

  protected readonly marked = ({ id, description }: BankLine, reason: string | null): void => {
    this.notice.set(`${reason === null ? 'Put back' : 'Left out'}: ${description}.`);
    if (reason !== null && this.store.onlyOpen()) return this.#leave(id, () => this.store.marked(id, reason));
    void this.store.marked(id, reason).then(() => this.#tally());
    if (this.open() === id) this.close(id);
  };

  protected readonly gone = (id: string, why: string): void => {
    const now = this.store.state();
    const line = now.kind === 'ready' ? now.lines.find((each) => each.id === id) : undefined;
    if (!line) return;
    if (this.store.onlyOpen()) {
      this.notice.set(`${why} Taken off the list: ${line.description}.`);
      return this.#leave(id);
    }
    if (this.open() !== id) return this.notice.set(`${why} That was: ${line.description}.`);
    this.notice.set(`${why} The list was read again.`);
    this.open.set('');
    this.#again();
  };

  #leave(id: string, take = () => this.store.booked(id)): void {
    const before = this.store.state();
    const index = before.kind === 'ready' ? before.lines.findIndex((line) => line.id === id) : -1;
    const inHand = this.open() === id;
    void take().then(() => this.#tally());
    const now = this.store.state();
    if (!inHand || now.kind !== 'ready') return;
    this.open.set('');
    const after = nextToCode(now.lines, index, codable);
    const next = now.lines[after];
    if (!next) return this.#focus('h1');
    this.held.set(after);
    this.unasked.set('');
    this.open.set(next.id);
  }

  protected readonly decided = (id: string, same: boolean): void => {
    this.notice.set(same ? 'Kept as one line.' : 'Counted as a different line. It can now be coded.');
    if (!same) {
      this.store.counted(id);
      this.#tally();
      return this.close(id);
    }
    this.open.set('');
    this.#again();
  };

  protected readonly reopened = (id: string, inHand: boolean): void => {
    this.last.forget(id);
    this.unasked.set(inHand ? '' : id);
    this.moves.update((count) => count + 1);
    this.store.reopened(id);
  };

  #again(): void {
    void this.store.load().then(() => {
      this.#tally();
      this.#focus('h1');
    });
  }

  #tally(): void {
    const now = this.store.state();
    if (now.kind === 'ready' && now.open !== null) this.#announcer.say(this.counted(now.open, now.held));
  }

  #rows(body: HTMLElement): HTMLElement[] {
    return [...body.querySelectorAll<HTMLElement>(':scope > tr.line')];
  }

  #focus(selector: string): void {
    afterNextRender(() => {
      const found = this.#host.nativeElement.querySelector<HTMLElement>(selector);
      found?.focus();
      if (found?.matches('.asked')) found.scrollIntoView({ block: 'center' });
    }, { injector: this.#injector });
  }
}
