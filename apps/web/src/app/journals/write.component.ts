import { afterNextRender, Component, ElementRef, inject, Injector, input, type OnInit, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API } from '../services.ts';
import { claimedQuestion } from '../bank/coding-texts.ts';
import { boxNine, codesFor, comesBack } from './journal-draft.ts';
import { movedWords } from '../moved-words.ts';
import type { JournalChoices } from './journals-api.ts';
import { journalSession } from './session.ts';
import { UnlockComponent } from './unlock.component.ts';
import { taxWords, WriteStore } from './write-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-write-journal',
  imports: [FinalYearComponent, NoticeComponent, PageComponent, RouterLink, UnlockComponent, ChartLinkComponent],
  template: `
    @let now = store.loaded();
    @let draft = store.draft();
    @let step = store.step();
    <app-page heading="Write a journal">
      <a back routerLink="/settings/journals"><span aria-hidden="true">‹</span> Journals</a>
      @if (now.kind === 'loading') {
        <p class="muted" role="status">Loading accounts…</p>
      } @else if (now.kind === 'failed') {
        <app-notice wrong>{{ now.words.join(' ') }}</app-notice>
        <button type="button" (click)="load()">Try again</button>
      } @else if (!session.may('journals.book')) {
        <app-notice wrong>You are not allowed to write journals.</app-notice>
      } @else {
        <app-unlock #lock (opened)="opened()" />
        <form class="journal" aria-label="Journal" novalidate (submit)="$event.preventDefault(); go()">
          <fieldset class="head" [disabled]="step.kind === 'sending'">
            <label>Date <input #date name="date" type="date" [value]="draft.date" (change)="store.date(date.value)" /></label>
            <label class="reason">Reason <input #reason name="reason" maxlength="200" autocomplete="off" [value]="draft.reason" (input)="store.reason(reason.value)" /></label>
          </fieldset>
          <app-final-year [date]="step.kind === 'checked' && step.plan.moved ? step.plan.moved.bookedOn : draft.date" />
          @if (now.choices.registered) {
            <p class="muted">An amount includes its GST.</p>
          }
          <ol>
            @for (line of draft.lines; track line.key; let index = $index) {
              <li>
                <fieldset [disabled]="step.kind === 'sending'">
                  <legend>Line {{ index + 1 }}</legend>
                  <label class="account">
                    Account
                    <select #account [attr.data-line]="line.key" (change)="store.account(line.key, account.value)">
                      <option value="" [selected]="!line.account">Choose…</option>
                      @for (each of now.choices.accounts; track each.code) {
                        <option [value]="each.code" [selected]="each.code === line.account">{{ each.code }} {{ each.name }}</option>
                      }
                    </select>
                  </label>
                  @if (now.choices.registered) {
                    <label>
                      GST code
                      <select #tax (change)="store.change(line.key, { tax: tax.value, reason: '', supplyInfo: '' })">
                        <option value="" [selected]="!line.tax">Choose…</option>
                        @for (each of codes(now.choices, line.account); track each.code) {
                          <option [value]="each.code" [selected]="each.code === line.tax">{{ each.label }}</option>
                        }
                      </select>
                    </label>
                    @if (line.tax === boxNine) {
                      <p class="muted whole">The amount is the GST itself, in Credit, not a price with GST. It goes into box 9, and the other line says what it is charged to. Say what it is for in the journal's reason, which the return shows beside it. Usual cases: the GST on the part of entertainment that income tax does not let you deduct, dated the day your income tax return for that year is filed or due, whichever is first; the GST on the private part of something you claimed it on; the GST in money you later received for a debt that you wrote off outside these books and claimed the GST back on.</p>
                    }
                    @for (code of now.choices.taxCodes; track code.code) {
                      @if (code.code === line.tax && code.reasons.length) {
                        <label>
                          Reason for the code
                          <select #why (change)="store.change(line.key, { reason: why.value })">
                            <option value="" [selected]="!line.reason">Choose…</option>
                            @for (each of code.reasons; track each.code) {
                              <option [value]="each.code" [selected]="each.code === line.reason">{{ each.label }}</option>
                            }
                          </select>
                        </label>
                      }
                      @if (code.code === line.tax && code.supplyInfo) {
                        @let back = comesBack(line);
                        <label>
                          {{ back ? claimedQuestion : 'Tax invoice' }}
                          <select #held (change)="store.change(line.key, { supplyInfo: held.value })">
                            <option value="" [selected]="!line.supplyInfo">{{ back ? 'Choose…' : 'Not said' }}</option>
                            <option value="held" [selected]="line.supplyInfo === 'held'">{{ back ? 'Yes' : 'Held' }}</option>
                            <option value="not_held" [selected]="line.supplyInfo === 'not_held'">{{ back ? 'No, I never had its tax invoice' : 'Not held' }}</option>
                          </select>
                        </label>
                        @if (back) {
                          <p class="muted whole">Bought before your books started here and GST never claimed? Choose Outside GST.</p>
                        }
                      }
                    }
                  }
                  <label class="sum">Debit <input #debit inputmode="decimal" autocomplete="off" [value]="line.debit" (input)="store.amount(line.key, 'debit', debit.value)" /></label>
                  <label class="sum">Credit <input #credit inputmode="decimal" autocomplete="off" [value]="line.credit" (input)="store.amount(line.key, 'credit', credit.value)" /></label>
                  @if (draft.lines.length > 2) {
                    <button type="button" class="quiet" (click)="store.remove(line.key)">Remove line {{ index + 1 }}</button>
                  }
                </fieldset>
              </li>
            }
          </ol>
          <p class="totals">Total: debit {{ figure(store.totals().debit) }}, credit {{ figure(store.totals().credit) }}</p>
          <button type="button" [disabled]="step.kind === 'sending'" (click)="add()">Add a line</button>
          <p class="short" aria-live="polite">
            @if (store.short()) {
              {{ store.short() }}
            }
          </p>
          @if (step.kind === 'locked') {
            <app-notice wrong>Journals are locked again. Nothing you typed is lost: unlock above, then press the button again.</app-notice>
          }
          @if (step.kind === 'failed') {
            <app-notice wrong>
              @for (words of step.words; track $index) {
                <span>{{ words }}</span>
              }
            </app-notice>
          }
          @if (step.kind === 'checked') {
            @if (step.words) {
              <app-notice wrong>{{ step.words.join(' ') }} <app-chart-link [said]="step.words" /></app-notice>
            }
            <app-notice>
              @if (step.plan.moved; as moved) {
                @for (words of movedWords(moved, step.plan.date); track $index) {
                  <span>{{ words }}</span>
                }
              }
              @for (words of taxLines(step.plan, now.choices); track $index) {
                <span>{{ words }}</span>
              }
              <span>Nothing is booked yet. A written journal cannot be changed, only undone.</span>
            </app-notice>
          }
          @if (lock.unlocked()) {
            <button type="submit" class="go" [disabled]="step.kind === 'sending'">{{ step.kind !== 'checked' ? 'Check journal' : step.plan.moved ? 'Book on ' + day(step.plan.moved.bookedOn) : 'Write journal' }}</button>
          }
        </form>
      }
    </app-page>
  `,
  styles: `
    form,
    app-notice span {
      display: flex;
      flex-direction: column;
    }
    form {
      align-items: start;
      gap: var(--s3);
    }
    .head,
    fieldset {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: var(--s3);
    }
    .head,
    ol,
    li,
    app-notice {
      align-self: stretch;
    }
    app-unlock {
      margin-bottom: var(--s3);
    }
    .reason {
      flex: 1 1 16rem;
    }
    ol {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      padding-block: var(--s3);
      border-bottom: 1px solid var(--line);
    }
    fieldset {
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .whole {
      flex: 1 0 100%;
    }
    .account {
      flex: 1 1 14rem;
      min-width: 0;
    }
    select {
      max-width: 100%;
    }
    .sum {
      width: 9rem;
    }
    .sum input {
      text-align: right;
    }
    .short {
      color: var(--late);
    }
    .short:empty {
      display: none;
    }
    button.go:disabled {
      cursor: not-allowed;
    }
    @media (max-width: 700px) {
      .head label,
      fieldset label:not(.sum),
      .account {
        flex: 1 1 100%;
      }
      .sum {
        flex: 1 1 8rem;
      }
    }
  `,
})
export class WriteJournalComponent implements OnInit {
  readonly from = input<string>();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  private readonly unlock = viewChild(UnlockComponent);
  protected readonly session = journalSession();
  protected readonly store = new WriteStore(this.#api, () => this.session.decimals());
  protected readonly codes = codesFor;
  protected readonly boxNine = boxNine;
  protected readonly claimedQuestion = claimedQuestion;
  protected readonly comesBack = comesBack;
  protected readonly movedWords = movedWords;

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    void this.store.load(this.session.today(), this.from());
  }

  protected day(date: string): string {
    return formatDay(date, 0);
  }

  protected figure(minor: bigint): string {
    return formatFigure(String(minor), this.session.decimals());
  }

  protected taxLines({ tax }: { tax: Parameters<typeof taxWords>[0] }, { taxCodes }: { taxCodes: Parameters<typeof taxWords>[1] }): string[] {
    return taxWords(tax, taxCodes, (amount) => this.money(amount));
  }

  protected money(amount: string): string {
    return formatFigure(amount, this.session.decimals());
  }

  protected add(): void {
    this.focus(`select[data-line="${this.store.add()}"]`);
  }

  protected async go(): Promise<void> {
    const { date, reason } = this.store.draft();
    const written = await this.store.send();
    if (written) {
      await this.#router.navigate(['/settings/journals', written.id]);
      return;
    }
    if (!date) return this.focus('input[name=date]');
    if (!reason.trim()) return this.focus('input[name=reason]');
    if (this.store.step().kind !== 'locked') return;
    await this.unlock()?.refresh();
    this.focus('app-unlock input');
  }

  protected opened(): void {
    this.focus(this.store.draft().date ? (this.store.balanced() ? 'form.journal button.go' : 'form.journal select') : 'input[name=date]');
  }

  protected focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
