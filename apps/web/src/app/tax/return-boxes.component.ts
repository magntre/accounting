import { ChangeDetectorRef, Component, ElementRef, inject, input, signal } from '@angular/core';
import { ReturnEntriesComponent } from './return-entries.component.ts';
import { counted, type Box } from './return-view.ts';

@Component({
  selector: 'app-return-boxes',
  host: { '(window:beforeprint)': 'openForPrint()', '(window:afterprint)': 'closeAfterPrint()' },
  imports: [ReturnEntriesComponent],
  template: `
    @for (box of boxes(); track box.number) {
      <details #part (toggle)="part.open" [class.listed]="box.entries?.length">
        <summary>
          <span class="number">{{ box.number }}</span>
          <span class="label">
            {{ box.label }}
            @if (box.entries?.length; as held) {
              <span class="listing no-print">{{ counted(held, 'entry', 'entries') }}</span>
            }
          </span>
          <span class="amount">{{ box.amount }}</span>
        </summary>
        <div class="inside">
          @if (box.working) {
            <p class="muted">{{ box.working }}</p>
          } @else if (box.entries?.length && part.open) {
            <app-return-entries [entries]="box.entries!" [whole]="printing()" counts="The box's figure counts them all." />
          } @else if (!box.entries?.length) {
            <p class="muted">No entries in this box.</p>
          }
        </div>
      </details>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    summary {
      display: grid;
      grid-template-columns: 2rem 1fr auto 1rem;
      gap: var(--s2);
      cursor: pointer;
      border-bottom: 1px solid var(--line);
      padding: var(--s2) 0;
    }
    summary::after {
      content: '▸' / '';
      color: var(--ink-2);
    }
    [open] summary::after {
      content: '▾' / '';
    }
    .listing {
      display: block;
      color: var(--ink-2);
      font-size: var(--label);
      text-decoration: underline;
    }
    .amount {
      font-variant-numeric: tabular-nums;
      text-align: end;
    }
    .inside {
      padding-inline-start: var(--s6);
    }
    .inside > p {
      margin: 0;
      padding: var(--s2) 0;
    }
    @media (max-width: 700px) {
      .inside {
        padding-inline-start: 0;
      }
    }
  `,
})
export class ReturnBoxesComponent {
  readonly boxes = input.required<readonly Box[]>();
  readonly printWhole = input(false);
  protected readonly counted = counted;
  protected readonly printing = signal(false);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #changes = inject(ChangeDetectorRef);
  #opened: HTMLDetailsElement[] = [];

  protected openForPrint(): void {
    if (this.printWhole()) this.#opened.push(...this.#host.nativeElement.querySelectorAll<HTMLDetailsElement>('details.listed:not([open])'));
    for (const part of this.#opened) part.open = true;
    this.printing.set(true);
    this.#changes.detectChanges();
  }

  protected closeAfterPrint(): void {
    for (const part of this.#opened) part.open = false;
    this.#opened = [];
    this.printing.set(false);
  }
}
