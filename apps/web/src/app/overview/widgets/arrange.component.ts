import { afterNextRender, Component, ElementRef, inject, Injector, input, output } from '@angular/core';
import { NoticeComponent } from '../../../../../../libs/web/src/notice.component.ts';
import { moved, type Arranged } from './arrange.ts';

@Component({
  selector: 'app-arrange',
  imports: [NoticeComponent],
  template: `
    <h2 id="arrange-heading" tabindex="-1">Arrange this page</h2>
    <p class="muted">On a narrow window the parts stand one under another, in this order.</p>
    <ul aria-labelledby="arrange-heading">
      @for (widget of list(); track widget.id; let first = $first, last = $last) {
        <li>
          <span class="name">{{ widget.title }}</span>
          <label class="check"><input type="checkbox" [attr.aria-label]="'Show ' + widget.title" [checked]="!widget.hidden" (change)="set(widget.id, { hidden: !widget.hidden })" /> Show</label>
          @if (widget.size === 'full') {
            <span class="column">Full width</span>
          } @else {
            <label class="column">
              Column
              <select #column [attr.aria-label]="'Column of ' + widget.title" (change)="set(widget.id, { column: column.value === '2' ? 2 : 1 })">
                <option value="1" [selected]="widget.column === 1">Left</option>
                <option value="2" [selected]="widget.column === 2">Right</option>
              </select>
            </label>
          }
          <button type="button" [id]="'up-' + widget.id" [attr.aria-label]="'Move ' + widget.title + ' up'" [attr.aria-disabled]="first" (click)="move(widget.id, -1)">Up</button>
          <button type="button" [id]="'down-' + widget.id" [attr.aria-label]="'Move ' + widget.title + ' down'" [attr.aria-disabled]="last" (click)="move(widget.id, 1)">Down</button>
        </li>
      }
    </ul>
    @if (failed()) {
      <app-notice wrong>We could not save how the page is arranged. Try again.</app-notice>
    }
    <div class="actions">
      <button type="button" class="go" [disabled]="busy()" (click)="save.emit()">Save</button>
      <button type="button" [disabled]="busy()" (click)="cancel.emit()">Cancel</button>
      <button type="button" [disabled]="busy()" (click)="usual.emit()">Use the usual page</button>
    </div>
  `,
  host: { class: 'sheet', role: 'region', 'aria-labelledby': 'arrange-heading' },
  styles: `
    :host {
      display: block;
    }
    h2 {
      margin: 0 0 var(--s2);
      font-size: var(--body);
    }
    ul {
      margin: 0 0 var(--s3);
      padding: 0;
      list-style: none;
    }
    li,
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
    }
    li {
      padding: var(--s2) 0;
      border-bottom: 1px solid var(--line);
    }
    .name {
      min-width: 9rem;
    }
    .column {
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: var(--s2);
      min-width: 12rem;
    }
    button[aria-disabled='true'] {
      opacity: 0.5;
    }
  `,
})
export class ArrangeComponent {
  readonly list = input.required<readonly Arranged[]>();
  readonly busy = input(false);
  readonly failed = input(false);
  readonly changed = output<Arranged[]>();
  readonly save = output();
  readonly cancel = output();
  readonly usual = output();
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  constructor() {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('h2')?.focus());
  }

  protected set(id: string, change: Partial<Pick<Arranged, 'column' | 'hidden'>>): void {
    this.changed.emit(this.list().map((widget) => (widget.id === id ? { ...widget, ...change } : widget)));
  }

  protected move(id: string, by: -1 | 1): void {
    this.changed.emit(moved(this.list(), id, by));
    afterNextRender(
      () => {
        if (document.activeElement === document.body) this.#host.nativeElement.querySelector<HTMLElement>(`#${by < 0 ? 'up' : 'down'}-${id}`)?.focus();
      },
      { injector: this.#injector },
    );
  }
}
