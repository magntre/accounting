import { Component, computed, input, output } from '@angular/core';
import { headingRows, headings, type FileRow } from './file-columns.ts';

export type ColumnAsked<Key extends string> = { readonly key: Key; readonly label: string; readonly none?: string };

@Component({
  selector: 'app-column-chooser',
  template: `
    @let now = chosen();
    <label>
      Row with the headings
      <select (change)="headingsOn.emit(+value($event))">
        @for (row of first(); track row.skip; let index = $index) {
          <option [value]="index" [selected]="index === at()">{{ row.skip + 1 }}: {{ row.cells.join(', ').slice(0, 60) }}</option>
        }
      </select>
    </label>
    <div class="pair">
      @for (column of columns(); track column.key) {
        <label>
          {{ column.label }}
          <select (change)="picked.emit({ key: column.key, column: value($event) })">
            <option value="">{{ column.none ?? 'Choose one' }}</option>
            @for (name of names(); track name) {
              <option [value]="name" [selected]="name === now[column.key]">{{ name }}</option>
            }
          </select>
        </label>
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      align-self: stretch;
    }
  `,
})
export class ColumnChooserComponent<Key extends string> {
  readonly rows = input.required<readonly FileRow[]>();
  readonly at = input.required<number>();
  readonly columns = input.required<readonly ColumnAsked<Key>[]>();
  readonly chosen = input.required<Readonly<Record<NoInfer<Key>, unknown>>>();
  readonly headingsOn = output<number>();
  readonly picked = output<{ readonly key: Key; readonly column: string }>();
  protected readonly first = computed(() => headingRows(this.rows()));
  protected readonly names = computed(() => headings(this.rows()[this.at()]!));

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }
}
