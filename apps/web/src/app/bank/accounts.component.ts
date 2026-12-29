import { Component, computed, ElementRef, inject, Injector, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../api.ts';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { AccountsStore } from './accounts-state.ts';
import { accountOf, accountRows, freeAccounts, giveFirstDay, mappingOf, saveProblem } from './accounts-texts.ts';
import { MappingFieldsComponent } from './mapping-fields.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-bank-accounts',
  imports: [MappingFieldsComponent, NoticeComponent, RouterLink, PageComponent],
  template: `
    @let now = store.list();
    @let form = store.form();
    @let step = store.save();
    @let busy = step.kind === 'sending';
    <app-page heading="Bank accounts">
      <div class="start">
        @if (step.kind === 'done') {
          <app-notice>{{ step.words }}</app-notice>
        }
        @if (step.kind === 'failed') {
          <app-notice wrong>
            {{ saveProblem(step.error, step.doing, step.undated) }}
            @if (step.error.requestId) {
              Reference: {{ step.error.requestId }}
            }
          </app-notice>
        }
        @switch (now.kind) {
          @case ('loading') {
            <p class="muted" role="status">Loading accounts…</p>
          }
          @case ('failed') {
            <app-notice wrong>
              The bank accounts could not be loaded.
              @if (now.error.requestId) {
                Reference: {{ now.error.requestId }}
              }
            </app-notice>
            <button type="button" (click)="store.load()">Try again</button>
          }
          @case ('ready') {
            @if (unread(); as error) {
              <app-notice wrong>
                The balances could not be read.
                @if (error.requestId) {
                  Reference: {{ error.requestId }}
                }
              </app-notice>
            }
            @if (now.accounts.length) {
              <table class="rows">
                <caption class="muted">What the books hold today, beside what the bank last said. Money owed shows as minus.</caption>
                <thead>
                  <tr>
                    <th scope="col">Account</th>
                    <th scope="col" class="amount">In the books</th>
                    <th scope="col" class="amount">At the bank</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of rows(); track row.id) {
                    <tr>
                      <td class="details">
                        {{ row.label }}
                        <span class="muted">{{ row.about }}</span>
                        <button class="quiet" type="button" [attr.aria-label]="'File columns of ' + row.label" [disabled]="busy" [attr.data-columns]="row.id" (click)="columns(row.id)">File columns</button>
                      </td>
                      <td class="amount">{{ row.books }}</td>
                      <td class="amount">
                        {{ row.bank }}
                        <span class="muted">{{ row.asAt }}</span>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              <p><a routerLink="/bank/imports">Take in a bank file</a></p>
            } @else {
              <p>There is no bank account yet. Add the first one to take in its lines.</p>
            }
            @switch (form.kind) {
              @case ('closed') {
                <button type="button" data-add [class.go]="!now.accounts.length" (click)="add()">Add a bank account</button>
              }
              @case ('reading') {
                <p class="muted" role="status">Loading the columns…</p>
              }
              @case ('unread') {
                <app-notice wrong>The columns could not be loaded.</app-notice>
                <button type="button" (click)="columns(form.id)">Try again</button>
              }
              @case ('add') {
                <form novalidate (submit)="sendAccount($event)">
                  <h2 tabindex="-1">Add a bank account</h2>
                  <h3>The account</h3>
                  <div class="pair">
                    <div class="cell">
                      @if (now.chart; as chart) {
                        <label>
                          Account in the chart
                          <select name="code" #code (change)="picked.set(code.value)">
                            <option value="">Choose one</option>
                            @for (account of free(); track account.code) {
                              <option [value]="account.code">{{ account.code }} {{ account.name }}</option>
                            }
                          </select>
                        </label>
                        @if (store.general().includes(picked())) {
                          <p class="muted">The general line for its type was chosen for this account on Report lines. That choice is taken off, so it counts as bank money.</p>
                        }
                        @if (!free().length) {
                          <p>Every account that could be one is taken. <a routerLink="/settings/chart">Add to the chart of accounts</a></p>
                        }
                      } @else {
                        <app-notice wrong>The chart of accounts could not be loaded, so none can be chosen.</app-notice>
                        <button type="button" (click)="store.load()">Try again</button>
                      }
                    </div>
                    <label>
                      Name
                      <input name="label" autocomplete="off" />
                    </label>
                    <label>
                      Currency
                      <select name="currency">
                        <option value="">{{ currency() }}</option>
                        <option value="EUR">EUR</option>
                        <option value="USD">USD</option>
                      </select>
                    </label>
                    <label>
                      Kind
                      <select name="kind">
                        <option value="">Everyday or card</option>
                        <option value="call">On call</option>
                        <option value="term">Term deposit</option>
                      </select>
                    </label>
                    <div class="cell">
                      <label>
                        First day of its lines
                        <input name="firstDate" type="date" />
                      </label>
                      <p class="muted">{{ now.noStart ? giveFirstDay : 'Leave it empty to start the day after the opening balances.' }}</p>
                    </div>
                  </div>
                  <h3>Columns of the bank’s file</h3>
                  <app-mapping-fields />
                  @if (step.kind === 'invalid') {
                    <app-notice wrong>{{ step.problem }}</app-notice>
                  }
                  <div class="actions">
                    <button class="go" type="submit" [disabled]="busy">Add account</button>
                    <button type="button" [disabled]="busy" (click)="cancel()">Cancel</button>
                  </div>
                </form>
              }
              @case ('columns') {
                <form novalidate (submit)="sendColumns($event, form.id)">
                  <h2 tabindex="-1">File columns of {{ label(form.id) }}</h2>
                  <p class="muted">These say how CSV files for this account are read from now on. Lines already read stay as they are.</p>
                  <app-mapping-fields [mapping]="form.mapping" />
                  @if (step.kind === 'invalid') {
                    <app-notice wrong>{{ step.problem }}</app-notice>
                  }
                  <div class="actions">
                    <button class="go" type="submit" [disabled]="busy">Save columns</button>
                    <button type="button" [disabled]="busy" (click)="cancel()">Cancel</button>
                  </div>
                </form>
              }
            }
          }
        }
      </div>
    </app-page>
  `,
  styles: `
    .start,
    form {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    form {
      align-self: stretch;
    }
    form > label,
    .cell > label {
      align-self: stretch;
    }
    .cell {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s2);
    }
    h2,
    h3,
    .cell p {
      margin: 0;
    }
    h2,
    h3 {
      font-size: var(--body);
      font-weight: var(--strong);
    }
    h3 {
      margin-top: var(--s3);
      color: var(--ink-2);
    }
    table {
      align-self: stretch;
    }
    td button {
      white-space: nowrap;
    }
    td span {
      display: block;
      font-size: var(--label);
      font-weight: 400;
    }
    .actions {
      display: flex;
      gap: var(--s3);
    }
  `,
})
export class BankAccountsComponent {
  protected readonly store = new AccountsStore(inject(API));
  protected readonly saveProblem = saveProblem;
  protected readonly giveFirstDay = giveFirstDay;
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  readonly #year = new Date().getFullYear();
  protected readonly picked = signal('');
  private readonly fields = viewChild(MappingFieldsComponent);

  protected readonly unread = computed(() => {
    const now = this.store.list();
    return now.kind === 'ready' && now.balances instanceof ApiError ? now.balances : null;
  });
  protected readonly rows = computed(() => {
    const now = this.store.list();
    const session = this.#session.state();
    const zone = session.kind === 'signed-in' ? session.session.timeZone : 'UTC';
    return now.kind === 'ready' ? accountRows(now.accounts, now.balances instanceof ApiError ? [] : now.balances, zone, this.#year) : [];
  });
  protected readonly free = computed(() => {
    const now = this.store.list();
    return now.kind === 'ready' && now.chart ? freeAccounts(now.chart, now.accounts) : [];
  });

  protected currency(): string {
    const session = this.#session.state();
    return session.kind === 'signed-in' ? session.session.currency : '';
  }

  constructor() {
    void this.store.load();
  }

  protected label(id: string): string {
    return this.rows().find((row) => row.id === id)?.label ?? '';
  }

  #opener = '';

  protected add(): void {
    this.#opener = '[data-add]';
    this.picked.set('');
    void this.store.open();
    this.#focusForm();
  }

  protected async columns(id: string): Promise<void> {
    this.#opener = `[data-columns="${CSS.escape(id)}"]`;
    await this.store.columns(id);
    this.#focusForm();
  }

  protected cancel(): void {
    this.store.close();
    focusAfterRender(this.#host.nativeElement, this.#opener, this.#injector);
  }

  protected sendAccount(event: Event): void {
    const account = accountOf(this.#fields(event));
    if (typeof account === 'string') return this.store.invalid(account);
    const unread = this.fields()?.refusalOf(account.mapping);
    if (unread) return this.store.invalid(unread);
    void this.store.add(account);
  }

  protected sendColumns(event: Event, id: string): void {
    const mapping = mappingOf(this.#fields(event));
    if (typeof mapping === 'string') return this.store.invalid(mapping);
    void this.store.change(id, mapping);
  }

  #fields(event: Event): FormData {
    event.preventDefault();
    return new FormData(event.target as HTMLFormElement);
  }

  #focusForm(): void {
    focusAfterRender(this.#host.nativeElement, 'form h2', this.#injector);
  }
}
