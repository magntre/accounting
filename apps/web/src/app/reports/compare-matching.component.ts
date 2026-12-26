import { ChangeDetectorRef, Component, computed, inject, input, model, signal } from '@angular/core';
import { choices, toMatch, type Draft, type Theirs } from './compare-matching.ts';

@Component({
  selector: 'app-compare-matching',
  template: `
    @let now = draft();
    <div class="pair">
      <label>
        Amounts are
        <select (change)="setSides(value($event) === 'sides')">
          <option value="sides" [selected]="now.sides">Debit and credit columns</option>
          <option value="signed" [selected]="!now.sides">One column, credits with a minus</option>
        </select>
      </label>
      @for (column of columns(); track column.key) {
        <label>
          {{ column.label }}
          <select (change)="set(column.key, value($event))">
            <option value="">{{ column.none }}</option>
            @for (name of names(); track name) {
              <option [value]="name" [selected]="name === now[column.key]">{{ name }}</option>
            }
          </select>
        </label>
      }
      <label>
        Text of the total row in their file, if any (such as Total)
        <input autocomplete="off" [value]="now.totalText" (input)="set('totalText', value($event))" />
      </label>
      @if (now.totalText) {
        <label>
          Column it is in
          <select (change)="set('totalColumn', value($event))">
            <option value="">Choose one</option>
            @for (name of names(); track name) {
              <option [value]="name" [selected]="name === now.totalColumn">{{ name }}</option>
            }
          </select>
        </label>
      }
    </div>
    @if (theirs().length) {
      <h2>Accounts</h2>
      <p class="muted">An account with the same code here is matched by itself. Choose ours for the others.</p>
      <label class="check">
        <input #all type="checkbox" [checked]="every()" (change)="every.set(all.checked)" />
        Show every account of the file
      </label>
      <div class="pair">
        @for (account of listed(); track account.code) {
          <label>
            {{ account.code }} {{ account.name }}
            <select (focus)="show(account.code)" (pointerdown)="show(account.code)" (change)="match(account.code, value($event))">
              <option value="">{{ codes().has(account.code) ? 'The same code here' : 'Not matched' }}</option>
              @for (ours of choices(accounts(), now.accounts[account.code] ?? '', opened() === account.code); track ours.code) {
                <option [value]="ours.code" [selected]="ours.code === now.accounts[account.code]">{{ ours.code }} {{ ours.name }}</option>
              }
            </select>
          </label>
        } @empty {
          <p class="muted">Every account of the file has its code here.</p>
        }
      </div>
    }
    <div class="pair">
      @for (kept of special; track kept.key) {
        <label>
          {{ kept.label }}
          <select (focus)="show(kept.key)" (pointerdown)="show(kept.key)" (change)="set(kept.key, value($event))">
            <option value="">None</option>
            @for (ours of choices(accounts(), now[kept.key], opened() === kept.key); track ours.code) {
              <option [value]="ours.code" [selected]="ours.code === now[kept.key]">{{ ours.code }} {{ ours.name }}</option>
            }
          </select>
        </label>
      }
    </div>
    @for (group of now.together; track $index; let at = $index) {
      <fieldset>
        <legend>Accounts of ours held as one there</legend>
        <div class="pair">
          @for (code of group; track $index; let place = $index) {
            <label>
              Account {{ place + 1 }}
              <select (focus)="show(at + ':' + place)" (pointerdown)="show(at + ':' + place)" (change)="keep(at, place, value($event))">
                <option value="">Choose one</option>
                @for (ours of choices(accounts(), code, opened() === at + ':' + place); track ours.code) {
                  <option [value]="ours.code" [selected]="ours.code === code">{{ ours.code }} {{ ours.name }}</option>
                }
              </select>
            </label>
          }
        </div>
        <p class="actions">
          <button type="button" (click)="keep(at, group.length, '')">Add an account</button>
          <button type="button" (click)="drop(at)">Remove this group</button>
        </p>
      </fieldset>
    }
    <p class="muted">
      <button type="button" class="quiet" (click)="group()">Hold accounts as one</button>
      for an account the old system keeps as one and these books keep as several
    </p>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-self: stretch;
      align-items: start;
      gap: var(--s3);
    }
    .pair,
    fieldset {
      align-self: stretch;
    }
    p,
    h2 {
      margin: 0;
    }
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      margin-bottom: var(--s2);
      color: var(--ink-2);
      font-size: var(--label);
    }
    label.check {
      flex-direction: row;
      align-items: center;
      gap: var(--s2);
      min-height: var(--control);
    }
    .check input {
      width: auto;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
  `,
})
export class CompareMatchingComponent {
  readonly draft = model.required<Draft>();
  readonly names = input.required<readonly string[]>();
  readonly theirs = input.required<readonly Theirs[]>();
  readonly accounts = input.required<readonly { code: string; name: string }[]>();
  protected readonly every = signal(false);
  protected readonly opened = signal('');
  protected readonly choices = choices;
  readonly #view = inject(ChangeDetectorRef);
  protected readonly codes = computed(() => new Set(this.accounts().map(({ code }) => code)));
  protected readonly listed = computed(() => toMatch(this.theirs(), this.codes(), this.draft(), this.every()));
  protected readonly columns = computed(() => [
    { key: 'code' as const, label: 'Account code column', none: 'Choose one' },
    { key: 'name' as const, label: 'Account name column', none: 'None' },
    ...(this.draft().sides
      ? [
          { key: 'debit' as const, label: 'Debit column', none: 'Choose one' },
          { key: 'credit' as const, label: 'Credit column', none: 'Choose one' },
        ]
      : [{ key: 'amount' as const, label: 'Amount column', none: 'Choose one' }]),
  ]);
  protected readonly special = [
    { key: 'retained' as const, label: 'Our account for earlier years’ profit' },
    { key: 'unrealised' as const, label: 'Our account for unrealised exchange' },
  ];

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected show(row: string): void {
    this.opened.set(row);
    this.#view.detectChanges();
  }

  protected set(key: 'code' | 'name' | 'amount' | 'debit' | 'credit' | 'totalText' | 'totalColumn' | 'retained' | 'unrealised', value: string): void {
    this.draft.update((now) => ({ ...now, [key]: value }));
  }

  protected setSides(sides: boolean): void {
    this.draft.update((now) => ({ ...now, sides }));
  }

  protected match(theirs: string, ours: string): void {
    this.draft.update((now) => ({ ...now, accounts: { ...now.accounts, [theirs]: ours } }));
  }

  protected group(): void {
    this.draft.update((now) => ({ ...now, together: [...now.together, ['', '']] }));
  }

  protected keep(at: number, place: number, code: string): void {
    this.draft.update((now) => ({ ...now, together: now.together.map((codes, index) => (index !== at ? codes : place < codes.length ? codes.with(place, code) : [...codes, code])) }));
  }

  protected drop(at: number): void {
    this.draft.update((now) => ({ ...now, together: now.together.filter((_, index) => index !== at) }));
  }
}
