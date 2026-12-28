import { Component, computed, inject, input, output, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { ApiError } from '../api.ts';
import { API, SESSION } from '../services.ts';
import { addYearEndLine, removeYearEndLine } from './reports-api.ts';
import { typedLine, typedProblem, type TypedView } from './year-end-view.ts';

@Component({
  selector: 'app-year-end-typed',
  imports: [NoticeComponent],
  template: `
    @let view = typed();
    <h2>Figures you type</h2>
    <p>These the books cannot work out. Each line is kept as typed: to correct one, remove it and add it again. Nothing is booked.</p>
    @if (view.lines.length) {
      <ul>
        @for (line of view.lines; track line.id) {
          <li>
            Box {{ line.box }}: {{ line.label }}, {{ line.amount }}{{ line.account ? ', from ' + line.account : '' }}{{ line.counted ? '' : ' (not counted: the books fill this box)' }}
            @if (may()) {
              <button type="button" class="quiet no-print" [disabled]="busy()" [attr.aria-label]="'Remove ' + line.label + ' from box ' + line.box" (click)="remove(line.id)">Remove</button>
            }
          </li>
        }
      </ul>
    }
    @if (may()) {
      @let exceptional = (chosen() || view.boxes[0]?.box) === view.exceptional.box;
      <form class="bar no-print" #form (submit)="add($event, form)">
        <label>
          Box
          <select name="box" (change)="chosen.set($any($event.target).value)">
            @for (each of view.boxes; track each.box) {
              <option [value]="each.box">{{ each.name }}</option>
            }
          </select>
        </label>
        <label>
          What it is
          <input name="label" required maxlength="100" />
        </label>
        <label>
          Amount
          <input name="amount" required inputmode="decimal" />
        </label>
        @if (exceptional) {
          <label>
            Out of which account
            <select name="account" required>
              <option value="">Choose</option>
              @for (each of view.exceptional.accounts; track $index) {
                <option [value]="each.code">{{ each.name }}</option>
              }
            </select>
          </label>
        }
        <button type="submit" [disabled]="busy()">Add line</button>
      </form>
      @if (exceptional) {
        <p class="no-print">Type the part of the account that is exceptional. It moves from the account's box to box {{ view.exceptional.box }}. Inland Revenue asks for this box only where the exceptional items together are more than 5% of turnover.</p>
      }
    }
    @if (problem()) {
      <app-notice wrong>{{ problem() }}</app-notice>
    }
  `,
  styleUrls: ['./reports.css', './statement-page.css', './year-end.css'],
})
export class YearEndTypedComponent {
  readonly typed = input.required<TypedView>();
  readonly changed = output();
  readonly #api = inject(API);
  #unsent?: { key: string; id: string };
  readonly #session = inject(SESSION);
  protected readonly may = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && !!now.session.permissions?.includes('reports.year_end.update');
  });
  protected readonly busy = signal(false);
  protected readonly chosen = signal('');
  protected readonly problem = signal('');

  protected add(event: Event, form: HTMLFormElement): void {
    event.preventDefault();
    const { to, decimals, exceptional } = this.typed();
    const entered = new FormData(form);
    const [box, label, amount] = ['box', 'label', 'amount'].map((name) => String(entered.get(name) ?? '')) as [string, string, string];
    const account = box === exceptional.box ? String(entered.get('account') ?? '') : '';
    const line = typedLine({ id: this.#idFor([to, box, label, amount, account]), to, box, label, amount, ...(account && { account }) }, decimals);
    if (typeof line === 'string') this.problem.set(line);
    else void this.#send(async () => {
      await addYearEndLine(this.#api, line);
      this.#unsent = undefined;
    });
  }

  #idFor(typed: string[]): string {
    const key = JSON.stringify(typed);
    if (this.#unsent?.key !== key) this.#unsent = { key, id: crypto.randomUUID() };
    return this.#unsent.id;
  }

  protected remove(id: string): void {
    void this.#send(() => removeYearEndLine(this.#api, id));
  }

  async #send(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.problem.set('');
    try {
      await work();
      this.changed.emit();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.problem.set(typedProblem(error));
    } finally {
      this.busy.set(false);
    }
  }
}
