import { afterNextRender, Component, ElementRef, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { changeAccount, failure, type Account } from './books-api.ts';
import { accountProblem, accountTypes } from './chart-texts.ts';

@Component({
  selector: 'app-rename-account',
  imports: [NoticeComponent],
  template: `
    <form (submit)="save($event)" (keydown.escape)="closed.emit()">
      <label>
        Name
        <input #nameBox type="text" maxlength="100" autocomplete="off" required [value]="name()" (input)="name.set(nameBox.value)" />
      </label>
      <label>
        Type
        <select #typeBox (change)="type.set(typeBox.value)">
          @for (each of types; track each.type) {
            <option [value]="each.type" [selected]="type() === each.type">{{ each.label }}</option>
          }
        </select>
      </label>
      <p class="muted">The type can change only while the account is not used and nothing is booked on it.</p>
      <div class="answers">
        <button type="submit" class="go" [disabled]="saving()">Save</button>
        <button type="button" (click)="closed.emit()">Cancel</button>
      </div>
      @if (problem(); as words) {
        <app-notice wrong>{{ words }}</app-notice>
      }
    </form>
  `,
  styles: `
    form {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    .answers {
      display: flex;
      gap: 0.5rem;
    }
  `,
})
export class RenameAccountComponent {
  readonly account = input.required<Account>();
  readonly saved = output();
  readonly closed = output();
  readonly #api = inject(API);
  protected readonly types = accountTypes;
  protected readonly name = linkedSignal(() => this.account().name);
  protected readonly type = linkedSignal(() => this.account().type);
  protected readonly saving = signal(false);
  protected readonly problem = signal('');
  protected readonly first = viewChild.required<ElementRef<HTMLInputElement>>('nameBox');

  constructor() {
    afterNextRender(() => this.first().nativeElement.focus());
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving()) return;
    this.saving.set(true);
    this.problem.set('');
    try {
      await changeAccount(this.#api, { code: this.account().code, name: this.name().trim(), type: this.type() });
      this.saved.emit();
    } catch (error) {
      this.problem.set(accountProblem(failure(error)));
    } finally {
      this.saving.set(false);
    }
  }
}
