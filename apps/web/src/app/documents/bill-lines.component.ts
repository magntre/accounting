import { booleanAttribute, Component, computed, input, output } from '@angular/core';
import { accountGroups, needsReason, taxed, type Choices, type LineText } from './repeat-draft.ts';

@Component({
  selector: 'app-bill-lines',
  template: `
    <ol>
      @for (line of lines(); track line.key; let index = $index) {
        <li>
          <fieldset class="fields">
            <legend>Line {{ index + 1 }}</legend>
            @if (!saved()) {
              <label class="wide">Description <input #about maxlength="500" autocomplete="off" [attr.data-line]="line.key" [value]="line.description" (input)="changed.emit({ key: line.key, change: { description: about.value } })" /></label>
            }
            <label class="wide">
              Account
              <select #account [attr.data-line]="saved() ? line.key : null" (change)="changed.emit({ key: line.key, change: { account: account.value } })">
                <option value="" [selected]="!line.account">Choose…</option>
                @for (group of groups(); track group.label) {
                  <optgroup [label]="group.label">
                    @for (each of group.accounts; track each.code) {
                      <option [value]="each.code" [selected]="each.code === line.account">{{ each.code }} {{ each.name }}</option>
                    }
                  </optgroup>
                }
              </select>
            </label>
            @if (choices().registered) {
              <label class="pair">
                GST code
                <select #tax (change)="changed.emit({ key: line.key, change: { taxCode: tax.value } })">
                  <option value="" [selected]="!line.taxCode">Choose…</option>
                  @for (each of choices().taxCodes; track each.code) {
                    <option [value]="each.code" [selected]="each.code === line.taxCode">{{ each.label }}</option>
                  }
                </select>
              </label>
              @if (selling() && needsReason(choices().taxCodes, line.taxCode)) {
                <label class="pair">
                  Why it is zero-rated
                  <select #reason (change)="changed.emit({ key: line.key, change: { taxReason: reason.value } })">
                    <option value="" [selected]="!line.taxReason">Choose…</option>
                    @for (each of reasonsFor(line.taxCode); track each.code) {
                      <option [value]="each.code" [selected]="each.code === line.taxReason">{{ each.label }}</option>
                    }
                  </select>
                </label>
              }
            }
            <label>{{ saved() && choices().registered ? 'Amount with GST' : 'Amount' }} <input #amount class="figure" inputmode="decimal" autocomplete="off" [value]="line.amount" (input)="changed.emit({ key: line.key, change: { amount: amount.value } })" /></label>
            @if (saved(); as item) {
              @if (choices().registered && taxed(line.taxCode)) {
                <label>GST in it <input #tax class="figure" inputmode="decimal" autocomplete="off" [value]="line.tax ?? ''" (input)="changed.emit({ key: line.key, change: { tax: tax.value } })" /></label>
                @if (item.kind === 'bill') {
                  <label>
                    Its tax invoice
                    <select #held (change)="changed.emit({ key: line.key, change: { supplyInfo: held.value } })">
                      <option value="" [selected]="!line.supplyInfo">Choose…</option>
                      <option value="held" [selected]="line.supplyInfo === 'held'">I hold it</option>
                      <option value="not_held" [selected]="line.supplyInfo === 'not_held'">I do not hold it</option>
                    </select>
                  </label>
                }
              }
              @if (item.abroad) {
                <label>Worth in {{ item.abroad }} in your old books <input #worth class="figure" inputmode="decimal" autocomplete="off" [value]="line.worth ?? ''" (input)="changed.emit({ key: line.key, change: { worth: worth.value } })" /></label>
              }
            }
            @if (lines().length > 1) {
              <button type="button" class="quiet" [attr.aria-label]="'Remove line ' + (index + 1)" (click)="removed.emit(line.key)">Remove</button>
            }
          </fieldset>
        </li>
      }
    </ol>
    <button type="button" class="quiet" data-add (click)="added.emit()">Add a line</button>
  `,
  styleUrl: './bill-form.css',
  styles: `
    :host,
    ol {
      display: grid;
      gap: var(--s3);
      margin: 0;
      padding: 0;
      list-style: none;
      min-width: 0;
    }
    fieldset {
      border: 1px solid var(--rim);
      padding: var(--s3);
      margin: 0;
      min-width: 0;
    }
    .figure {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    ol ~ button,
    li button {
      justify-self: start;
    }
  `,
})
export class BillLinesComponent {
  readonly lines = input.required<readonly LineText[]>();
  readonly choices = input.required<Choices>();
  readonly changed = output<{ key: number; change: Partial<LineText> }>();
  readonly added = output();
  readonly removed = output<number>();
  readonly saved = input<{ readonly kind: 'invoice' | 'bill'; readonly abroad: string | null }>();

  readonly selling = input(false, { transform: booleanAttribute });

  protected readonly taxed = taxed;
  protected readonly needsReason = needsReason;
  protected readonly reasonsFor = (chosen: string) => this.choices().taxCodes.find(({ code }) => code === chosen)?.reasons;
  protected readonly groups = computed(() => accountGroups(this.choices().accounts, this.selling() || this.saved()?.kind === 'invoice'));
}
