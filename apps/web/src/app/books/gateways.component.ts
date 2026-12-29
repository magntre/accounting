import { afterNextRender, Component, ElementRef, inject, Injector, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { currenciesFor } from '../documents/bill-draft.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import type { Choice, Gateways } from './gateways-api.ts';
import { GatewaysStore } from './gateways-state.ts';
import { beforeSaving, gatewayProblem, inAccount } from './gateways-texts.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-gateways',
  imports: [NoticeComponent, PageComponent, RouterLink, SayDirective],
  template: `
    @let now = store.shown();
    @let step = store.saving();
    <app-page heading="Payment gateways">
      <p say class="muted">A payment the billing system reports goes into an account for the gateway that took it, not straight into the bank. When the money is paid out, code that bank line to the same account.</p>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          <app-notice wrong>We could not read the gateways.</app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          @if (now.gateways.length) {
            <table class="rows">
              <thead>
                <tr><th scope="col">Code</th><th scope="col">Currency</th><th scope="col">Account</th><th scope="col" class="amount">In the account now</th></tr>
              </thead>
              <tbody>
                @for (each of now.gateways; track each.gateway + each.currency) {
                  <tr tabindex="-1" [attr.data-row]="each.gateway + ' ' + each.currency">
                    <td>{{ each.gateway }}</td>
                    <td>{{ each.currency }}</td>
                    <td class="holds-names">{{ each.code }} {{ name(now.accounts, each.code) }}</td>
                    <td class="amount">{{ inAccount(now.accounts, each.code) }}</td>
                  </tr>
                }
              </tbody>
            </table>
            <p class="muted">The amounts include money still on its way to the ledger.</p>
          } @else {
            <p class="muted">No gateway has an account yet.</p>
          }
          @if (session.may('gateways.update')) {
            <form novalidate aria-labelledby="set" (submit)="save($event, { gateway: gateway.value.trim(), currency: currency.value, code: code.value }, now)" (input)="forget()">
              <h2 id="set">Add a gateway, or move one</h2>
              <p class="muted">If the billing system reports bank transfers too, give their code an account here as well: an invoice the billing system has sent cannot be paid from a bank line.</p>
              <div class="fields">
                <div class="field">
                  <label>Code the billing system sends <input #gateway maxlength="32" autocomplete="off" aria-describedby="gateway-rule" [value]="asked.get('gateway') ?? ''" /></label>
                  <span id="gateway-rule" class="muted">1 to 32 of the small letters a to z, digits and -.</span>
                </div>
                <label>
                  Currency
                  <select #currency>
                    @for (each of currencies; track each) {
                      <option [value]="each" [selected]="each === asked.get('currency')">{{ each }}</option>
                    }
                  </select>
                </label>
                <label>
                  Account
                  <select #code>
                    <option value="">Choose one</option>
                    @for (each of now.accounts; track each.code) {
                      <option [value]="each.code">{{ each.code }} {{ each.name }}</option>
                    }
                  </select>
                </label>
              </div>
              <p><a routerLink="/settings/chart">Add to the chart of accounts</a></p>
              @if (step.kind === 'failed') {
                <app-notice wrong>{{ problem(step.error) }}</app-notice>
              }
              <p class="actions">
                <button #saveButton type="submit" class="go" [disabled]="step.kind === 'saving'">Save</button>
                @if (step.kind === 'saved') {
                  <span class="muted" appSay>Saved.</span>
                }
              </p>
              @if (asking(); as asked) {
                <app-notice>{{ asked.words }}</app-notice>
                <p class="actions">
                  <button type="button" (click)="saveButton.focus(); choose(asked.choice)">Yes, save it</button>
                  <button class="no" type="button" (click)="saveButton.focus(); asking.set(undefined)">No</button>
                </p>
              }
            </form>
          }
        }
      }
    </app-page>
  `,
  styles: `
    form {
      display: grid;
      gap: var(--s3);
      margin-top: var(--s4);
      max-width: 44rem;
    }
    h2,
    p {
      margin: 0;
    }
    .fields {
      display: grid;
      gap: var(--s3);
      grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
    }
    label,
    .field {
      display: grid;
      align-content: start;
      gap: var(--s1);
      min-width: 0;
    }
    .actions {
      display: flex;
      align-items: center;
      gap: var(--s3);
    }
    th.amount {
      white-space: normal;
    }
  `,
})
export class GatewaysComponent {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly session = journalSession();
  protected readonly asked = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly store = new GatewaysStore(inject(API));
  protected readonly currencies = currenciesFor(this.session.currency());
  protected readonly asking = signal<{ readonly choice: Choice; readonly words: string } | undefined>(undefined);
  protected readonly problem = gatewayProblem;
  protected readonly inAccount = inAccount;

  constructor() {
    void this.store.load();
  }

  protected name(accounts: Gateways['accounts'], code: string): string {
    return accounts.find((account) => account.code === code)?.name ?? '';
  }

  protected forget(): void {
    this.asking.set(undefined);
    this.store.forget();
  }

  protected save(event: Event, choice: Choice, books: Gateways): void {
    event.preventDefault();
    const words = beforeSaving(choice, books);
    if (!words) return void this.choose(choice);
    this.asking.set({ choice, words });
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.no')?.focus(), { injector: this.#injector });
  }

  protected async choose(choice: Choice): Promise<void> {
    this.asking.set(undefined);
    if (!(await this.store.save(choice))) return;
    afterNextRender(() => {
      const host = this.#host.nativeElement;
      if (document.activeElement !== document.body && !host.querySelector('form')?.contains(document.activeElement)) return;
      host.querySelector<HTMLElement>(`[data-row="${choice.gateway} ${choice.currency}"]`)?.focus();
    }, { injector: this.#injector });
  }
}
