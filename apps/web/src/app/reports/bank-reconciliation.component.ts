import { Component, computed, inject, input, signal, type OnChanges } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { bankAccounts, type BankAccount } from '../bank/bank-api.ts';
import { wireAmount } from '../bank/parts-draft.ts';
import { API, SESSION } from '../services.ts';
import { BusinessNameComponent } from './business-name.component.ts';
import { reconciledProblem, reconciliationView, statementGiven, statementTyped } from './reconciliation-view.ts';
import { ReportStore } from './report-state.ts';
import { dayAsked, lastMonthEnd, reportProblem, today, worthRetrying } from './report-texts.ts';
import { bankReconciliation, bankReconciliationExport, markBankReconciled, takeBackBankReconciled, type ReconciledAsked, type ReconciliationAsked } from './reports-api.ts';
import { ANNOUNCER } from '../../../../../libs/web/src/announcer.ts';

@Component({
  selector: 'app-bank-reconciliation',
  imports: [RouterLink, BusinessNameComponent, NoticeComponent, PageComponent],
  template: `
    @let now = store.state();
    @let held = accounts();
    <app-page heading="Bank reconciliation">
      <app-business-name />
      @if (held?.length) {
        <form bar class="bar no-print" (submit)="show($event, account.value, date.value, statement.value)">
          <label>
            Bank account
            <select #account>
              @for (each of held; track each.id) {
                <option [value]="each.id" [selected]="each.id === asked()?.account">{{ each.label }}</option>
              }
            </select>
          </label>
          <label>
            At the end of
            <input #date type="date" required [value]="asked()?.date" />
          </label>
          <label>
            Balance on the statement
            <input #statement inputmode="decimal" autocomplete="off" [value]="typed()" aria-describedby="statement-hint" />
          </label>
          <p id="statement-hint" class="muted hint">Type a minus sign when the bank is owed. Leave it empty to use the bank feed's balance, when it has one for that day.</p>
          <button type="submit">Show</button>
        </form>
      }
      @if (held?.length) {
        @if (unreadable()) {
          <app-notice wrong>The balance on the statement is not an amount. Write it like 1,253.00.</app-notice>
        }
      }
      @if (failed(); as error) {
        <app-notice wrong>{{ problem(error) }}</app-notice>
        <p><button type="button" (click)="reload()">Try again</button></p>
      } @else if (held && !held.length) {
        <p>There is no bank account yet. <a routerLink="/bank/accounts">Add one under Bank accounts</a>.</p>
      } @else if (now.kind === 'loading') {
        <p class="muted" role="status">Adding up…</p>
      } @else if (now.kind === 'failed') {
        <app-notice wrong>
          {{ problem(now.error) }}
          @if (now.error.requestId && worthRetrying(now.error)) {
            Reference: {{ now.error.requestId }}
          }
        </app-notice>
        @if (worthRetrying(now.error)) {
          <p><button type="button" (click)="store.load(asked()!)">Try again</button></p>
        }
      } @else {
        @let view = shown()!;
        <p>{{ view.title }}</p>
        @for (warning of view.warnings; track warning) {
          <app-notice wrong>{{ warning }}</app-notice>
        }
        @if (view.waiting) {
          <p>{{ view.waiting }}</p>
        }
        @if (view.closed) {
          <p>{{ view.closed }}</p>
        }
        <dl>
          @for (balance of view.balances; track balance.key) {
            <div>
              <dt>{{ balance.label }}</dt>
              <dd class="amount">{{ balance.value }}</dd>
            </div>
          }
        </dl>
        @if (view.agreed) {
          <p>{{ view.agreed }}</p>
        }
        @if (view.ask) {
          <p>{{ view.ask }}</p>
        }
        @if (view.reconciled; as last) {
          <p>{{ last.said }}</p>
          @for (change of last.changed; track change) {
            <app-notice wrong>{{ change }}</app-notice>
          }
          @if (may()) {
            <p class="no-print"><button type="button" [disabled]="busy()" (click)="takeBack(last.id)">Take this record back</button></p>
          }
        }
        @if (may()) {
          @if (view.record.asked; as asked) {
            <p class="no-print"><button type="button" [disabled]="busy()" (click)="record(asked)">{{ view.record.label }}</button></p>
            @if (view.record.note) {
              <p class="muted no-print">{{ view.record.note }}</p>
            }
            <p class="muted no-print">It notes that you checked this. Nothing is closed or locked.</p>
          }
          @if (view.record.needs) {
            <p class="muted no-print">{{ view.record.needs }}</p>
          }
          @if (refusal()) {
            <app-notice wrong>{{ refusal() }}</app-notice>
          }
        }
        @for (group of view.groups; track group.why) {
          <h2>{{ group.heading }}</h2>
          <table class="rows" role="table">
            <caption class="hidden">{{ group.heading }}, with what each adds to the difference</caption>
            <thead>
              <tr role="row">
                <th scope="col" role="columnheader" class="day">Date</th>
                <th scope="col" role="columnheader" class="details">Details</th>
                <th scope="col" role="columnheader" class="amount">Adds to the difference</th>
              </tr>
            </thead>
            <tbody>
              @for (item of group.items; track item.key) {
                <tr role="row">
                  <td role="cell" class="day">{{ item.date }}</td>
                  <td role="cell" class="details"><a [routerLink]="item.way.path" [queryParams]="item.way.query">{{ item.description }}</a> <span class="muted">{{ item.other }}</span></td>
                  <td role="cell" class="amount">{{ item.amount }}</td>
                </tr>
              }
            </tbody>
            <tfoot>
              <tr role="row">
                <th scope="row" role="rowheader" colspan="2">Total</th>
                <td role="cell" class="amount">{{ group.total }}</td>
              </tr>
            </tfoot>
          </table>
        }
        @if (view.unexplained) {
          <p class="left">Not explained: <span class="amount">{{ view.unexplained }}</span></p>
          @if (view.causes) {
            <app-notice wrong>{{ view.causes }}</app-notice>
          }
        }
        @if (view.opening) {
          <p class="muted">{{ view.opening }}</p>
        }
        <p class="actions no-print">
          <button type="button" (click)="print()">Print</button>
          <a [href]="file(asked()!)" download>Download CSV</a>
        </p>
      }
    </app-page>
  `,
  styleUrl: './reports.css',
  styles: `
    dl {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s4);
      margin: 0;
    }
    dt {
      font-size: var(--label);
      color: var(--ink-2);
    }
    dd {
      margin: 0;
      font-weight: var(--strong);
    }
    .day {
      white-space: nowrap;
    }
    .details .muted {
      display: block;
    }
    .left {
      font-weight: var(--strong);
    }
    .hidden {
      position: absolute;
      clip-path: inset(50%);
    }
    .hint {
      flex-basis: 100%;
      margin: 0;
    }
    @media screen and (min-width: 701px) {
      .hint {
        order: 1;
      }
    }
    @media screen and (max-width: 700px) {
      table {
        display: block;
      }
      tr > .amount {
        flex-basis: 100%;
        text-align: right;
      }
    }
  `,
})
export class BankReconciliationComponent implements OnChanges {
  readonly account = input<string>();
  readonly date = input<string>();
  readonly statement = input<string>();
  readonly #api = inject(API);
  readonly #announcer = inject(ANNOUNCER);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ReportStore((asked: ReconciliationAsked) => bankReconciliation(this.#api, asked));
  protected readonly accounts = signal<readonly BankAccount[] | undefined>(undefined);
  protected readonly failed = signal<ApiError | undefined>(undefined);
  protected readonly asked = signal<ReconciliationAsked | undefined>(undefined);
  protected readonly typed = signal('');
  protected readonly unreadable = signal(false);
  protected readonly shown = computed(() => {
    const now = this.store.state();
    const session = this.#session.state();
    return now.kind === 'ready' ? reconciliationView(now.report, session.kind === 'signed-in' ? session.session.timeZone : 'UTC') : undefined;
  });
  protected readonly may = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && !!now.session.permissions?.includes('reports.bank_reconciliation.record');
  });
  protected readonly busy = signal(false);
  protected readonly refusal = signal('');
  protected readonly problem = reportProblem;
  protected readonly worthRetrying = worthRetrying;
  protected readonly file = bankReconciliationExport;

  ngOnChanges(): void {
    void this.reload();
  }

  protected async reload(): Promise<void> {
    this.failed.set(undefined);
    try {
      if (!this.accounts()) this.accounts.set(await bankAccounts(this.#api));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.failed.set(error);
      return;
    }
    const accounts = this.accounts()!;
    const account = accounts.find((each) => each.id === this.account()) ?? accounts[0];
    if (!account) return;
    const now = this.#session.state();
    const date = dayAsked(this.date()) ?? lastMonthEnd(today(now.kind === 'signed-in' ? now.session.timeZone : 'UTC'));
    const statement = statementGiven(this.statement());
    this.typed.set(statement === undefined ? '' : wireAmount(BigInt(statement), account.decimals));
    this.unreadable.set(false);
    this.refusal.set('');
    this.asked.set({ account: account.id, date, statement });
    await this.store.load(this.asked()!);
  }

  protected show(event: Event, id: string, date: string, text: string): void {
    event.preventDefault();
    const account = this.accounts()?.find((each) => each.id === id);
    if (!account || !date) return;
    const read = statementTyped(text, account.decimals);
    this.unreadable.set(!read);
    if (!read) return;
    const { statement } = read;
    const asked = this.asked();
    if (asked?.account === id && asked.date === date && asked.statement === statement) void this.store.load(asked);
    else void this.#router.navigate([], { queryParams: { account: id, date, statement } });
  }

  protected record(asked: ReconciledAsked): void {
    void this.#send(() => markBankReconciled(this.#api, asked)).then(() => {
      if (!this.refusal()) this.#announcer.say(this.shown()?.reconciled?.said ?? '');
    });
  }

  protected takeBack(id: string): void {
    void this.#send(() => takeBackBankReconciled(this.#api, id)).then(() => {
      if (!this.refusal()) this.#announcer.say('Reconciled record taken back.');
    });
  }

  async #send(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.refusal.set('');
    try {
      await work();
    } catch (error) {
      const failed = error instanceof ApiError ? error : new ApiError(0, 'unreachable', '');
      this.refusal.set(reconciledProblem(failed.details[0]?.code, reportProblem(failed)));
    }
    await this.store.load(this.asked()!);
    this.busy.set(false);
  }

  protected print(): void {
    window.print();
  }
}
