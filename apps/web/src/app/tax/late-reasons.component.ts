import { Component, computed, input, output, signal } from '@angular/core';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';
import { differ, itemByItem, leftOutWords, none, reasonWords, shared, type Chosen, type OldGroup } from './late-reasons.ts';

export type Reasoned = { readonly end: string; readonly ids: readonly string[]; readonly reason: string };

@Component({
  selector: 'app-late-reasons',
  imports: [SayDirective],
  template: `
    <h2 class="no-print">Items more than two years old</h2>
    <p class="no-print">These are more than two years old. The law allows them only for one of these reasons. Accounting keeps your answer with the return.</p>
    @for (group of groups(); track group.end) {
      <div class="no-print">
        @if (isApart(group)) {
          @for (item of group.items; track item.id) {
            <fieldset>
              <legend>{{ item.words }}</legend>
              @for (choice of choices; track choice.value) {
                <label class="choice">
                  <input type="radio" [name]="'reason-' + item.id" [checked]="chosen()[group.end]?.[item.id] === choice.value" (change)="choose(group.end, [item.id], choice.value)" />
                  {{ choice.words }}
                </label>
              }
            </fieldset>
          }
        } @else {
          <fieldset>
            <legend>Why was the GST not claimed in the period ending {{ group.ending }}?</legend>
            <ul>
              @for (item of group.items; track item.id) {
                <li>{{ item.words }}</li>
              }
            </ul>
            @for (choice of choices; track choice.value) {
              <label class="choice">
                <input type="radio" [name]="'reason-' + group.end" [checked]="same(group) === choice.value" (change)="chooseAll(group, choice.value)" />
                {{ choice.words }}
              </label>
            }
          </fieldset>
        }
        @if (group.items.length > 1) {
          <button type="button" class="quiet" (click)="turn(group)">{{ isApart(group) ? 'Choose one for all of these' : 'Choose for each item' }}</button>
        }
      </div>
    }
    <p appSay>{{ leftOut() }}</p>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--s3);
    }
    fieldset {
      margin: 0 0 var(--s3);
      padding: 0;
      border: 0;
      min-width: 0;
    }
    legend {
      padding: 0;
      font-weight: var(--strong);
      overflow-wrap: anywhere;
    }
    .choice {
      display: flex;
      flex-direction: row;
      gap: var(--s3);
      align-items: center;
      min-height: var(--control);
      color: var(--ink);
      font-size: var(--body);
    }
    .choice input {
      flex: none;
      width: 1.1rem;
      height: 1.1rem;
      min-height: 0;
      margin: 0;
    }
    p:empty {
      display: none;
    }
  `,
})
export class LateReasonsComponent {
  readonly groups = input.required<readonly OldGroup[]>();
  readonly chosen = input.required<Chosen>();
  readonly decimals = input.required<number>();
  readonly reasoned = output<Reasoned>();
  readonly cleared = output<string>();
  protected readonly choices = Object.entries({ ...reasonWords, [none]: 'None of these' }).map(([value, words]) => ({ value, words }));
  protected readonly apart = signal<ReadonlySet<string>>(new Set());
  protected readonly leftOut = computed(() => leftOutWords(this.groups(), this.chosen(), this.decimals()));

  protected same(group: OldGroup): string | undefined {
    return shared(this.chosen(), group);
  }

  protected choose(end: string, ids: readonly string[], reason: string): void {
    this.reasoned.emit({ end, ids, reason });
  }

  protected chooseAll({ end, items }: OldGroup, reason: string): void {
    this.choose(end, items.map(({ id }) => id), reason);
  }

  protected isApart(group: OldGroup): boolean {
    return itemByItem(this.apart(), this.chosen(), group);
  }

  protected turn(group: OldGroup): void {
    const together = this.isApart(group);
    if (differ(this.chosen(), group)) this.cleared.emit(group.end);
    this.apart.update((was) => new Set(together ? [...was].filter((end) => end !== group.end) : [...was, group.end]));
  }
}
