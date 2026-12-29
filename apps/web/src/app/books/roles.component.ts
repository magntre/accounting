import { afterNextRender, Component, ElementRef, inject, Injector, input, output, signal } from '@angular/core';
import type { AccountRole } from '../../../../../libs/api/src/account-roles.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import type { Account, RoleChoice } from './books-api.ts';
import { RolesStore } from './roles-state.ts';
import { AddExchangeComponent } from './add-exchange.component.ts';
import { AddTransfersComponent } from './add-transfers.component.ts';
import { eligible, firstMissingExchange, forGood, forGoodWords, missingRole, roleLabel, saveProblem } from './roles-texts.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-chart-roles',
  imports: [AddExchangeComponent, AddTransfersComponent, NoticeComponent, SayDirective],
  template: `
    @let now = store.roles();
    @let step = store.saving();
    <details #panel [open]="opened() ?? missing(now)" (toggle)="opened.set(panel.open)">
    <summary>Accounts the books need</summary>
    <p class="muted">The books book some things by themselves. Say which account each of these goes to.</p>
    @if (now.kind === 'loading') {
      <p class="muted" role="status">Loading…</p>
    } @else if (now.kind === 'failed') {
      @if (step.kind === 'saved') {
        <p class="muted" appSay>Saved.</p>
      }
      <app-notice wrong>These could not be loaded.</app-notice>
      <p><button type="button" (click)="store.load()">Try again</button></p>
    } @else {
      @for (each of now.roles; track each.role) {
        <form (submit)="save($event, each, chosen.value, now.used)">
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
          <button #saveButton type="submit" [attr.aria-label]="'Save ' + label(each.role)" [disabled]="step.kind === 'saving' && step.role !== each.role">Save</button>
          @if (each.role === 'transfers' && each.code === null) {
            <app-add-transfers (added)="reload()" />
          }
          @if (each.role === missingExchange(now.roles)) {
            <app-add-exchange (added)="reload()" />
          }
          @if (asking(); as asked) {
            @if (asked.role === each.role) {
              <app-notice>{{ warning(asked.code, accounts()) }}</app-notice>
              <button type="button" (click)="saveButton.focus(); choose(each.role, asked.code)">Yes, choose it</button>
              <button class="no" type="button" (click)="saveButton.focus(); asking.set(undefined)">No</button>
            }
          }
          @if (step.kind !== 'idle' && step.role === each.role) {
            @switch (step.kind) {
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
    </details>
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
    summary {
      min-height: var(--control);
      margin-bottom: var(--s3);
      cursor: pointer;
      color: var(--act);
    }
  `,
})
export class ChartRolesComponent {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly accounts = input.required<readonly Account[]>();
  readonly added = output();
  protected readonly store = new RolesStore(inject(API));
  protected readonly picked = signal<Partial<Record<AccountRole, string>>>({});
  protected readonly label = roleLabel;
  protected readonly options = eligible;
  protected readonly problem = saveProblem;
  protected readonly missing = missingRole;
  protected readonly missingExchange = firstMissingExchange;
  protected readonly warning = forGoodWords;
  protected readonly opened = signal<boolean | undefined>(undefined);
  protected readonly asking = signal<{ role: AccountRole; code: string } | undefined>(undefined);

  constructor() {
    void this.store.load();
  }

  protected reload(): void {
    this.opened.set(true);
    this.added.emit();
    void this.store.load();
  }

  protected pick(role: AccountRole, code: string): void {
    this.asking.set(undefined);
    this.picked.update((picked) => ({ ...picked, [role]: code }));
  }

  protected async save(event: Event, { role, code: current }: RoleChoice, code: string, used: readonly string[]): Promise<void> {
    event.preventDefault();
    if (!code) return;
    if (!forGood(role, code, current, used)) return this.choose(role, code);
    this.asking.set({ role, code });
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.no')?.focus(), { injector: this.#injector });
  }

  protected async choose(role: AccountRole, code: string): Promise<void> {
    this.asking.set(undefined);
    if (!(await this.store.choose(role, code))) return;
    if (this.store.saving().kind === 'failed') return;
    this.picked.update((picked) => ({ ...picked, [role]: undefined }));
  }
}
