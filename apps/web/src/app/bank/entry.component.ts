import { afterNextRender, Component, ElementRef, inject, Injector, input, output, type OnInit } from '@angular/core';
import { formatFigure } from '../format.ts';
import { NoticeComponent } from '../notice.component.ts';
import { API } from '../services.ts';
import { EntryStore, type Line } from './entry-state.ts';

@Component({
  selector: 'app-entry',
  imports: [NoticeComponent],
  template: `
    @let now = store.state();
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading accounts…</p>
      }
      @case ('failed') {
        <app-notice wrong>{{ now.problems.join(' ') }}</app-notice>
        <p>
          <button type="button" (click)="load()">Try again</button>
          <button type="button" class="quiet" (click)="closed.emit()">Close</button>
        </p>
      }
      @case ('ready') {
        <form (submit)="$event.preventDefault(); go()" aria-label="Code this line" (keydown.enter)="enter($event)">
          @for (part of now.parts; track $index; let index = $index) {
            <fieldset [disabled]="now.busy">
              @if (now.parts.length > 1) {
                <legend>Part {{ index + 1 }}</legend>
              }
              <label class="pays">
                Account or document
                <select #pays (change)="choosePays(index, pays.value)">
                  <option value="" [selected]="!part.pays">Choose…</option>
                  @if (now.choices.documents.length) {
                    <optgroup label="Open documents">
                      @for (each of now.choices.documents; track each.id) {
                        <option [value]="'document ' + each.id" [selected]="isDocument(part.pays, each.id)">
                          {{ each.kind === 'bill' ? 'Bill' : 'Invoice' }} {{ each.number }} {{ each.party }}, {{ money(each.outstanding.amount) }} open
                        </option>
                      }
                    </optgroup>
                  }
                  <optgroup label="Accounts">
                    @for (each of now.choices.accounts; track each.code) {
                      <option [value]="'account ' + each.code" [selected]="isAccount(part.pays, each.code)">{{ each.code }} {{ each.name }}</option>
                    }
                  </optgroup>
                </select>
              </label>
              @if (now.choices.registered && !isPaying(part.pays)) {
                <label>
                  Tax code
                  <select #tax (change)="store.change(index, { tax: tax.value, reason: '', supplyInfo: '' })">
                    <option value="" [selected]="!part.tax">Choose…</option>
                    @for (each of now.choices.taxCodes; track each.code) {
                      <option [value]="each.code" [selected]="each.code === part.tax">{{ each.label }}</option>
                    }
                  </select>
                </label>
                @for (code of now.choices.taxCodes; track code.code) {
                  @if (code.code === part.tax && code.reasons.length) {
                    <label>
                      Reason
                      <select #reason (change)="store.change(index, { reason: reason.value })">
                        <option value="" [selected]="!part.reason">Choose…</option>
                        @for (each of code.reasons; track each.code) {
                          <option [value]="each.code" [selected]="each.code === part.reason">{{ each.label }}</option>
                        }
                      </select>
                    </label>
                  }
                  @if (code.code === part.tax && code.supplyInfo) {
                    <label>
                      Tax invoice
                      <select #held (change)="hold(index, held.value)">
                        <option value="" [selected]="!part.supplyInfo">Not said</option>
                        <option value="held" [selected]="part.supplyInfo === 'held'">Held</option>
                        <option value="not_held" [selected]="part.supplyInfo === 'not_held'">Not held</option>
                      </select>
                    </label>
                  }
                }
              }
              <label class="sum">
                Amount
                <input #amount inputmode="decimal" autocomplete="off" [value]="part.amount" (input)="store.change(index, { amount: amount.value })" />
              </label>
              @if (now.parts.length > 1) {
                <button type="button" class="quiet" (click)="store.remove(index)">Remove part {{ index + 1 }}</button>
              }
            </fieldset>
          }
          @if (now.problems.length) {
            <app-notice wrong>
              @for (problem of now.problems; track $index) {
                <span>{{ problem }}</span>
              }
            </app-notice>
          }
          @if (now.plan; as plan) {
            <table class="rows fit" aria-live="polite">
              <caption class="muted">What will be booked</caption>
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col" class="amount">Debit</th>
                  <th scope="col" class="amount">Credit</th>
                </tr>
              </thead>
              <tbody>
                @for (each of plan.entry; track $index) {
                  <tr>
                    <td>{{ each.code }} {{ each.name }}</td>
                    <td class="amount">{{ each.side === 'debit' ? money(each.amount.amount) : '' }}</td>
                    <td class="amount">{{ each.side === 'credit' ? money(each.amount.amount) : '' }}</td>
                  </tr>
                }
              </tbody>
            </table>
            @for (each of plan.tax; track $index) {
              <p class="muted">{{ label(each.code) }}: {{ money(each.tax.amount) }} tax on {{ money(each.net.amount) }}</p>
            }
            @for (each of plan.paid; track $index) {
              <p class="muted">Pays {{ money(each.amount.amount) }} of {{ each.kind }} {{ each.number }}</p>
            }
            @for (each of plan.warnings; track $index) {
              <app-notice>{{ each }}</app-notice>
            }
            @for (each of plan.hints; track $index) {
              <p class="muted">{{ each }}</p>
            }
          }
          <div class="actions">
            <button type="submit" class="go" [disabled]="now.busy">{{ now.plan ? 'Book' : 'Show what will be booked' }}</button>
            <button type="button" [disabled]="now.busy" (click)="store.split()">Split</button>
            <button type="button" class="quiet" (click)="closed.emit()">Close</button>
          </div>
        </form>
      }
    }
  `,
  styles: `
    :host {
      display: block;
      padding-block: var(--s3);
      font-weight: 400;
    }
    form,
    app-notice span {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    fieldset {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: var(--s3);
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      font-size: var(--label);
      color: var(--ink-2);
    }
    label {
      max-width: 100%;
    }
    select {
      max-width: 100%;
    }
    .sum input {
      width: 10rem;
      text-align: right;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
    }
  `,
})
export class EntryComponent implements OnInit {
  readonly line = input.required<Line>();
  readonly booked = output<void>();
  readonly closed = output<void>();
  protected store!: EntryStore;
  readonly #api = inject(API);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  ngOnInit(): void {
    this.store = new EntryStore(this.#api, this.line());
    this.load();
  }

  protected load(): void {
    void this.store.load().then(() => this.#focus('select'));
  }

  protected async go(): Promise<void> {
    if (await this.store.go()) this.booked.emit();
    else this.#focus('button[type="submit"]');
  }

  protected enter(event: Event): void {
    if (!(event.target instanceof HTMLSelectElement)) return;
    event.preventDefault();
    void this.go();
  }

  protected money(amount: string): string {
    return formatFigure(amount, this.line().decimals);
  }

  protected label(code: string): string {
    const now = this.store.state();
    return (now.kind === 'ready' && now.choices.taxCodes.find((each) => each.code === code)?.label) || code;
  }

  protected choosePays(index: number, value: string): void {
    const at = value.indexOf(' ');
    const id = value.slice(at + 1);
    const pays = { document: { document: id }, account: { account: id } };
    this.store.change(index, { pays: value === '' ? undefined : pays[value.slice(0, at) as keyof typeof pays] });
  }

  protected hold(index: number, value: string): void {
    this.store.change(index, { supplyInfo: value === 'held' || value === 'not_held' ? value : '' });
  }

  protected isPaying(pays: object | undefined): boolean {
    return pays !== undefined && 'document' in pays;
  }

  protected isDocument(pays: object | undefined, id: string): boolean {
    return pays !== undefined && 'document' in pays && pays.document === id;
  }

  protected isAccount(pays: object | undefined, code: string): boolean {
    return pays !== undefined && 'account' in pays && pays.account === code;
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
