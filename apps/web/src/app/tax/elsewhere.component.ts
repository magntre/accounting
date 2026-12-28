import { afterNextRender, Component, ElementRef, inject, Injector, output, signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { ElsewhereStore } from './elsewhere-state.ts';
import { offered } from './elsewhere-texts.ts';

@Component({
  selector: 'app-filed-elsewhere',
  imports: [NoticeComponent],
  template: `
    @let choices = store.choices();
    @let step = store.step();
    @if (store.done()) {
      <p class="done" role="status" tabindex="-1">{{ store.done() }}</p>
    }
    @if (choices && offered(choices) && session.may('tax.returns.file')) {
      <section aria-labelledby="elsewhere">
        @if (step.kind === 'choosing') {
          <h2 id="elsewhere">Returns filed in the old system</h2>
          @if (choices.periods.length) {
            <label>
              Filed in the old system up to and including
              <select #through (change)="chosen.set(through.value)">
                <option value="" disabled [selected]="!chosen()">Choose one</option>
                @for (period of choices.periods; track period.end) {
                  <option [value]="period.end" [selected]="period.end === chosen()">{{ day(period.end) }}</option>
                }
              </select>
            </label>
            <p class="actions"><button type="button" class="ask" [disabled]="!chosen()" (click)="ask(through.value)">Record as filed there…</button></p>
          }
          @if (choices.recorded.length) {
            <label>
              Take back what was recorded, from the latest back to
              <select #from (change)="back.set(from.value)">
                <option value="" disabled [selected]="!back()">Choose one</option>
                @for (period of choices.recorded; track period.end) {
                  <option [value]="period.end" [selected]="period.end === back()">{{ day(period.end) }}</option>
                }
              </select>
            </label>
            <p class="actions"><button type="button" class="ask-back" [disabled]="!back()" (click)="askBack(from.value)">Take back…</button></p>
          }
        } @else {
          <h2 id="elsewhere">{{ step.plan.title }}</h2>
          <p>{{ step.plan.words }}</p>
          @if (step.plan.held) {
            <p>{{ step.plan.held }}</p>
          }
          @if (step.plan.note) {
            <p>{{ step.plan.note }}</p>
          }
          <p class="actions">
            <button type="button" class="cancel" (click)="cancel()">Cancel</button>
            <button type="button" class="go" [disabled]="store.busy()" (click)="record()">{{ step.plan.taking ? 'Take back' : 'Record' }}</button>
          </p>
        }
        @if (store.problem()) {
          <app-notice wrong>{{ store.problem() }}</app-notice>
        }
      </section>
    }
  `,
  styles: `
    :host:empty {
      display: none;
    }
    :host,
    section {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    p,
    h2 {
      margin: 0;
    }
    h2 {
      font-size: var(--body);
      font-weight: var(--strong);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
  `,
})
export class FiledElsewhereComponent {
  readonly recorded = output();
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly session = journalSession();
  protected readonly store = new ElsewhereStore(inject(API), () => this.session.decimals());
  protected readonly chosen = signal('');
  protected readonly back = signal('');
  protected readonly offered = offered;

  constructor() {
    void this.store.load();
  }

  protected day(date: string): string {
    return formatDay(date, Number(this.session.today().slice(0, 4)));
  }

  protected ask(through: string): void {
    this.store.ask(through);
    this.#focus('.cancel');
  }

  protected askBack(from: string): void {
    this.store.askBack(from);
    this.#focus('.cancel');
  }

  protected cancel(): void {
    const step = this.store.step();
    const taking = step.kind === 'confirming' && step.plan.taking;
    this.store.forget();
    this.#focus(taking ? '.ask-back' : '.ask');
  }

  protected async record(): Promise<void> {
    const recorded = await this.store.record();
    this.chosen.set('');
    this.back.set('');
    if (!recorded) return;
    this.recorded.emit();
    this.#focus('.done');
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
