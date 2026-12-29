import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import type { PayrollRole } from './pay-accounts-api.ts';
import { PayAccountsStore } from './pay-accounts-state.ts';
import { payLabels, payOptions, payProblem, stillMissing } from './pay-accounts-texts.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-pay-accounts',
  imports: [NoticeComponent, PageComponent, RouterLink, SayDirective],
  template: `
    @let now = store.shown();
    @let step = store.saving();
    <app-page heading="Payroll accounts">
      <p say class="muted">A payroll system sends each pay run as totals. Choose the account each total is booked to. Several may share one account.</p>
      @if (session.may('payroll.runs.read')) {
        <p><a routerLink="/purchases/pay-runs">See the pay runs sent</a></p>
      }
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          <app-notice wrong>We could not read the payroll accounts.</app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          <p>{{ missing(now.accounts) }}</p>
          <p class="muted">A pay run already sent to the ledger keeps its accounts. One that is held takes the accounts chosen here when the payroll system sends it again. An account chosen here cannot be given another job later, such as GST, a bank account or a payment gateway.</p>
          <p><a routerLink="/settings/chart">Add to the chart of accounts</a></p>
          @for (each of now.accounts; track each.role) {
            <form novalidate (submit)="save($event, each.role, picked()[each.role] ?? each.code)">
              <label>
                {{ labels[each.role] }}
                <select [disabled]="!session.may('payroll.accounts.update')" (change)="pick(each.role, account.value)" [attr.aria-describedby]="step.kind === 'unchosen' && step.role === each.role ? 'unchosen-' + each.role : null" #account>
                  @if (!each.code) {
                    <option value="" [selected]="!picked()[each.role]">Not chosen</option>
                  }
                  @for (option of options(each.types, now.candidates); track option.code) {
                    <option [value]="option.code" [selected]="option.code === (picked()[each.role] ?? each.code)">{{ option.code }} {{ option.name }}</option>
                  }
                </select>
              </label>
              @if (session.may('payroll.accounts.update')) {
                <button type="submit" [attr.aria-label]="'Save ' + labels[each.role]" [disabled]="step.kind === 'saving'">Save</button>
              }
              @if (step.kind !== 'idle' && step.role === each.role) {
                @switch (step.kind) {
                  @case ('unchosen') {
                    <app-notice wrong [id]="'unchosen-' + each.role">Choose an account first.</app-notice>
                  }
                  @case ('saving') {
                    <p class="muted" role="status">Saving…</p>
                  }
                  @case ('saved') {
                    <p class="muted" appSay>Saved.</p>
                  }
                  @case ('failed') {
                    <app-notice wrong>{{ problem(step.error) }}</app-notice>
                  }
                }
              }
            </form>
          }
        }
      }
    </app-page>
  `,
  styles: `
    form {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: var(--s3);
      margin-bottom: var(--s3);
    }
    label {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--s1);
      min-width: 0;
      max-width: 100%;
    }
    select {
      width: 22rem;
      max-width: 100%;
    }
    p {
      margin: 0 0 var(--s3);
    }
  `,
})
export class PayAccountsComponent {
  protected readonly session = journalSession();
  protected readonly store = new PayAccountsStore(inject(API));
  protected readonly picked = signal<Partial<Record<PayrollRole, string>>>({});
  protected readonly labels = payLabels;
  protected readonly options = payOptions;
  protected readonly problem = payProblem;
  protected readonly missing = stillMissing;

  constructor() {
    void this.store.load();
  }

  protected pick(role: PayrollRole, code: string): void {
    this.store.chosen();
    this.picked.update((picked) => ({ ...picked, [role]: code }));
  }

  protected async save(event: Event, role: PayrollRole, code: string | null): Promise<void> {
    event.preventDefault();
    if (await this.store.save(role, code)) this.picked.update((picked) => ({ ...picked, [role]: undefined }));
  }
}
