import { Component, computed, input, model } from '@angular/core';
import { headingRows, headings, type FileRow } from '../bank/file-columns.ts';
import { chosenAt, leftOut, meaning, mostAccounts, mostWords, readAccounts, typeLabel, typeWords, type Choice } from './chart-file.ts';
import { accountTypes } from './chart-texts.ts';

@Component({
  selector: 'app-chart-columns',
  template: `
    @let now = choice();
    @let view = read();
    <p>This file has its own headings. Say which columns to read.</p>
    <label>
      Row with the headings
      <select (change)="headingsOn(+value($event))">
        @for (row of first(); track row.skip; let index = $index) {
          <option [value]="index" [selected]="index === now.at">{{ row.skip + 1 }}: {{ row.cells.join(', ').slice(0, 60) }}</option>
        }
      </select>
    </label>
    <div class="pair">
      @for (column of columns; track column.key) {
        <label>
          {{ column.label }}
          <select (change)="set(column.key, value($event))">
            <option value="">Choose one</option>
            @for (name of names(); track name) {
              <option [value]="name" [selected]="name === now[column.key]">{{ name }}</option>
            }
          </select>
        </label>
      }
    </div>
    @if (words().length && words().length <= mostWords) {
      <fieldset>
        <legend>Types in the file</legend>
        @for (word of words(); track word) {
          <label>
            {{ word || 'No type' }}
            <select (change)="means(word, value($event))">
              <option value="" [selected]="!meaningOf(word)">Choose one</option>
              @for (ours of types; track ours.type) {
                <option [value]="ours.type" [selected]="meaningOf(word) === ours.type">{{ ours.label }}</option>
              }
              <option [value]="leftOut" [selected]="meaningOf(word) === leftOut">Leave these rows out</option>
            </select>
          </label>
        }
      </fieldset>
    }
    @if (view.accounts.length) {
      <div class="sample" tabindex="0" role="region" aria-label="Accounts as read">
        <table class="rows">
          <caption class="muted">{{ view.accounts.length }} read from the file</caption>
          <thead>
            <tr>
              <th scope="col">Row</th>
              <th scope="col">Code</th>
              <th scope="col">Name</th>
              <th scope="col">Type</th>
            </tr>
          </thead>
          <tbody>
            @for (account of view.accounts.slice(0, mostAccounts); track account.row) {
              <tr>
                <td>{{ account.row }}</td>
                <td>{{ account.code }}</td>
                <td>{{ account.name }}</td>
                <td>{{ label(account.type) || 'Not chosen' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
    @if (view.left.length) {
      <p class="muted">Left out: {{ view.left.length === 1 ? 'row' : 'rows' }} {{ view.left.join(', ') }}.</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      align-self: stretch;
    }
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    .sample {
      max-height: 20rem;
      overflow: auto;
    }
  `,
})
export class ChartColumnsComponent {
  readonly rows = input.required<readonly FileRow[]>();
  readonly choice = model.required<Choice>();
  protected readonly types = accountTypes;
  protected readonly leftOut = leftOut;
  protected readonly mostWords = mostWords;
  protected readonly mostAccounts = mostAccounts;
  protected readonly label = typeLabel;
  protected readonly columns = [
    { key: 'code', label: 'Code column' },
    { key: 'name', label: 'Name column' },
    { key: 'type', label: 'Type column' },
  ] as const;
  protected readonly first = computed(() => headingRows(this.rows()));
  protected readonly names = computed(() => headings(this.rows()[this.choice().at]!));
  protected readonly words = computed(() => typeWords(this.rows(), this.choice()));
  protected readonly read = computed(() => readAccounts(this.rows(), this.choice()));

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  protected meaningOf(word: string): string {
    return meaning(word, this.choice());
  }

  protected headingsOn(at: number): void {
    this.choice.set(chosenAt(this.rows(), at, this.choice()));
  }

  protected set(key: 'code' | 'name' | 'type', column: string): void {
    this.choice.update((now) => ({ ...now, [key]: column }));
  }

  protected means(word: string, ours: string): void {
    this.choice.update((now) => ({ ...now, words: { ...now.words, [word]: ours } }));
  }
}
