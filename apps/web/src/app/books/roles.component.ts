import { Component, inject, input, signal } from '@angular/core';
import type { AccountRole } from '../../../../../libs/api/src/account-roles.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import type { Account } from './books-api.ts';
import { RolesStore } from './roles-state.ts';
import { eligible, roleLabel, saveProblem } from './roles-texts.ts';

@Component({
  selector: 'app-chart-roles',
  imports: [NoticeComponent],
  template: `
    @let now = store.roles();
    @let step = store.saving();
    <h2>Accounts the books need</h2>
    <p class="muted">The books book some things by themselves. Say which account each of these goes to.</p>
    @if (now.kind === 'loading') {
      <p class="muted" role="status">Loading…</p>
    } @else if (now.kind === 'failed') {
      @if (step.kind === 'saved') {
        <p class="muted" role="status">Saved.</p>
      }
      <app-notice wrong>These could not be loaded.</app-notice>
      <p><button type="button" (click)="store.load()">Try again</button></p>
    } @else {
      @for (each of now.roles; track each.role) {
        <form (submit)="save($event, each.role, chosen.value)">
          <label>
            {{ label(each.role) }}
            <select #chosen (change)="pick(each.role, chosen.value)">
              @if (each.code === null) {
                <option value="" disabled [selected]="!picked()[each.role]">Not chosen</option>
              }
              @for (account of options(each.role, accounts(), now.roles); track account.code) {
                <option [value]="account.code" [selected]="account.code === (picked()[each.role] ?? each.code)">{{ account.code }} {{ account.name }}</option>
              }
            </select>
          </label>
          <button type="submit" [attr.aria-label]="'Save ' + label(each.role)" [disabled]="step.kind === 'saving' && step.role !== each.role">Save</button>
          @if (step.kind !== 'idle' && step.role === each.role) {
            @switch (step.kind) {
              @case ('saving') {
                <p class="muted" role="status">Saving…</p>
              }
              @case ('saved') {
                <p class="muted" role="status">Saved.</p>
              }
              @case ('failed') {
                <app-notice wrong>{{ problem(step.error) }}</app-notice>
              }
            }
          }
        </form>
      }
    }
  `,
  styles: `
    form {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: var(--s3);
      margin-bottom: var(--s3);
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
export class ChartRolesComponent {
  readonly accounts = input.required<readonly Account[]>();
  protected readonly store = new RolesStore(inject(API));
  protected readonly picked = signal<Partial<Record<AccountRole, string>>>({});
  protected readonly label = roleLabel;
  protected readonly options = eligible;
  protected readonly problem = saveProblem;

  constructor() {
    void this.store.load();
  }

  protected pick(role: AccountRole, code: string): void {
    this.picked.update((picked) => ({ ...picked, [role]: code }));
  }

  protected async save(event: Event, role: AccountRole, code: string): Promise<void> {
    event.preventDefault();
    if (!code || !(await this.store.choose(role, code))) return;
    if (this.store.saving().kind === 'failed') return;
    this.picked.update((picked) => ({ ...picked, [role]: undefined }));
  }
}
