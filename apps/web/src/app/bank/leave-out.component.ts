import { afterNextRender, Component, ElementRef, inject, Injector, input, output, type OnInit } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import type { BankLine } from './bank-api.ts';
import { LeaveStore } from './leave-state.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';

@Component({
  selector: 'app-leave-out',
  imports: [NoticeComponent, ChartLinkComponent],
  template: `
    @let now = store.state();
    @if (line().excluded === null) {
      <details>
        <summary>Leave this line out instead</summary>
        <form aria-label="Leave this line out" (submit)="$event.preventDefault(); mark(why.value)">
          <label>
            Why leave it out?
            <input #why maxlength="200" autocomplete="off" />
          </label>
          <button type="submit" [disabled]="now.busy">Leave out</button>
        </form>
      </details>
    } @else {
      <p class="muted">A line left out is not counted and takes no coding until it is put back.</p>
      <p class="actions">
        <button type="button" class="back" [disabled]="now.busy" (click)="mark(null)">Put it back</button>
        <button type="button" class="quiet" (click)="closed.emit()">Close</button>
      </p>
    }
    @if (now.problems.length) {
      <app-notice wrong>{{ now.problems.join(' ') }} <app-chart-link [said]="now.problems" /></app-notice>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      padding-block: var(--s2);
      font-weight: 400;
    }
    summary {
      width: fit-content;
      cursor: pointer;
      color: var(--ink-2);
      font-size: var(--label);
    }
    form,
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: var(--s3);
    }
    form {
      padding-block-start: var(--s3);
    }
    label {
      flex: 1 1 14rem;
      max-width: 24rem;
    }
  `,
})
export class LeaveOutComponent implements OnInit {
  readonly line = input.required<BankLine>();
  readonly marked = input.required<(line: BankLine, reason: string | null) => void>();
  readonly gone = input.required<(id: string, why: string) => void>();
  readonly closed = output<void>();
  protected store!: LeaveStore;
  readonly #api = inject(API);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  ngOnInit(): void {
    this.store = new LeaveStore(this.#api, this.line().id);
    if (this.line().excluded !== null) afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('button.back')?.focus(), { injector: this.#injector });
  }

  protected async mark(entered: string | null): Promise<void> {
    const marked = this.marked();
    const gone = this.gone();
    const line = this.line();
    const outcome = await this.store.mark(entered);
    if (outcome === 'stays') return;
    if ('gone' in outcome) gone(line.id, outcome.gone);
    else marked(line, outcome.reason);
  }
}
