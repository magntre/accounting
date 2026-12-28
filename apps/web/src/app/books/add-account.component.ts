import { Component, inject, output, signal } from '@angular/core';
import type { AccountOffer } from '../../../../../libs/api/src/routes.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { addAccount, failure, offerAccount } from './books-api.ts';
import { accountProblem, accountTypes } from './chart-texts.ts';

@Component({
  selector: 'app-add-account',
  imports: [NoticeComponent],
  template: `
    @let offered = offer();
    <details>
      <summary>Add an account</summary>
      <form (submit)="add($event)">
        <label>
          Name
          <input #nameBox type="text" maxlength="100" autocomplete="off" required [value]="name()" (change)="name.set(nameBox.value.trim()); propose()" />
        </label>
        <label>
          Type
          <select #typeBox required [value]="type()" (change)="type.set(typeBox.value); propose()">
            <option value="" disabled [selected]="!type()">Choose a type</option>
            @for (each of types; track each.type) {
              <option [value]="each.type" [selected]="type() === each.type">{{ each.label }}</option>
            }
          </select>
        </label>
        <label>
          Code
          <input #codeBox type="text" maxlength="20" autocomplete="off" required [value]="code()" (input)="code.set(codeBox.value.trim())" />
        </label>
        @if (offered) {
          <label>
            Report line
            <select #lineBox (change)="pick(lineBox.value)">
              <option value="" [selected]="!line()">Usual: {{ usual(offered) }}</option>
              @for (each of offered.lines; track each.key) {
                <option [value]="each.key" [selected]="line() === each.key">{{ each.name }}</option>
              }
            </select>
          </label>
        }
        <button type="submit" class="go" [disabled]="saving()">Add account</button>
        @if (problem(); as words) {
          <app-notice wrong>{{ words }}</app-notice>
        }
        @if (done(); as words) {
          <app-notice>{{ words }}</app-notice>
        }
      </form>
    </details>
  `,
  styles: `
    summary {
      min-height: var(--control);
      cursor: pointer;
      color: var(--act);
    }
    form {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
  `,
})
export class AddAccountComponent {
  readonly added = output();
  readonly #api = inject(API);
  protected readonly types = accountTypes;
  protected readonly name = signal('');
  protected readonly type = signal('');
  protected readonly code = signal('');
  protected readonly line = signal('');
  protected readonly offer = signal<AccountOffer | undefined>(undefined);
  protected readonly saving = signal(false);
  protected readonly problem = signal('');
  protected readonly done = signal('');
  #picked = false;
  #turn = 0;

  protected usual({ lines, usual }: AccountOffer): string {
    return lines.find(({ key }) => key === usual)?.name ?? usual;
  }

  protected pick(line: string): void {
    this.#picked = true;
    this.line.set(line);
  }

  protected async propose(): Promise<void> {
    const turn = ++this.#turn;
    const offer = this.name() && this.type() ? await offerAccount(this.#api, this.name(), this.type()).catch(() => undefined) : undefined;
    if (turn !== this.#turn) return;
    this.offer.set(offer);
    const kept = this.#picked && offer?.lines.some(({ key }) => key === this.line());
    this.#picked = Boolean(kept);
    if (!kept) this.line.set(offer?.suggested ?? '');
  }

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving()) return;
    this.saving.set(true);
    this.problem.set('');
    this.done.set('');
    try {
      const account = await addAccount(this.#api, { code: this.code(), name: this.name(), type: this.type(), reportLine: this.line() || null });
      this.done.set(`Added ${account.code} ${account.name}.`);
      this.#turn++;
      this.#picked = false;
      this.name.set('');
      this.code.set('');
      this.line.set('');
      this.offer.set(undefined);
      this.added.emit();
    } catch (error) {
      this.problem.set(accountProblem(failure(error)));
    } finally {
      this.saving.set(false);
    }
  }
}
