import { afterNextRender, Component, computed, ElementRef, inject, Injector, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { boxes } from '../tax/nz-boxes.ts';
import { ReturnEntriesComponent } from '../tax/return-entries.component.ts';
import { CompareGstStore } from './compare-gst-state.ts';
import { firstEnded, gstProblem, gstView, periodLabel, typedBoxes } from './compare-gst-view.ts';
import { reportProblem, today } from './report-texts.ts';

const required: ReadonlySet<string> = new Set(['5', '11', '15']);
const calculated: ReadonlySet<string> = new Set(['7', '8', '10', '12', '14']);

@Component({
  selector: 'app-compare-gst',
  imports: [NoticeComponent, ReturnEntriesComponent],
  template: `
    @let now = store.periods();
    @let step = store.run();
    <h2>GST return</h2>
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading…</p>
      }
      @case ('failed') {
        <app-notice wrong>{{ problem(now.error) }}</app-notice>
        <p><button type="button" (click)="store.load()">Try again</button></p>
      }
      @case ('ready') {
        @if (!now.periods.length) {
          <p class="muted">There is no period to compare: the business is not registered for GST here, or every period is recorded as filed.</p>
        } @else {
          <form (submit)="compare($event, period.value)">
            <fieldset [disabled]="step.kind === 'comparing'">
              <label>
                GST period
                <select #period (change)="store.forget()">
                  @for (each of now.periods; track each.end) {
                    <option [value]="each.end" [selected]="each.end === first()">{{ label(each) }}</option>
                  }
                </select>
              </label>
              <p class="muted">Type the boxes of your old system’s return. Boxes 5, 11 and 15 are needed. An empty box 6, 9 or 13 is compared as zero.</p>
              @for (box of typed; track box.number) {
                <label>
                  Box {{ box.number }}: {{ box.label }}
                  <input inputmode="text" autocomplete="off" [required]="needed.has(box.number)" (input)="type(box.number, $event)" />
                </label>
              }
              <details>
                <summary>Calculated boxes, to compare them too</summary>
                @for (box of worked; track box.number) {
                  <label>
                    Box {{ box.number }}: {{ box.label }}
                    <input inputmode="text" autocomplete="off" (input)="type(box.number, $event)" />
                  </label>
                }
              </details>
              <button type="submit" class="go" [disabled]="step.kind === 'comparing'">Compare the return</button>
            </fieldset>
          </form>
        }
      }
    }
    <div class="outcome" tabindex="-1">
      @switch (step.kind) {
        @case ('comparing') {
          <p class="muted" role="status">Comparing…</p>
        }
        @case ('failed') {
          <app-notice wrong>
            {{ refusal(step.error) }}
            @if (step.error.requestId && !step.error.details.length) {
              Reference: {{ step.error.requestId }}
            }
          </app-notice>
        }
        @case ('compared') {
          @let view = shown()!;
          <p>{{ view.title }}</p>
          @if (view.agrees) {
            <app-notice>The boxes you gave agree.</app-notice>
          }
          @for (part of [{ heading: 'Boxes that differ', lines: view.differences }, { heading: 'Out by five cents or less', lines: view.small }]; track part.heading) {
            @if (part.lines.length) {
              <h3>{{ part.heading }}</h3>
              <table class="rows">
                <caption class="muted">Difference is ours less theirs.</caption>
                <thead>
                  <tr>
                    <th scope="col" class="details">Box</th>
                    <th scope="col" class="amount">Theirs</th>
                    <th scope="col" class="amount">Ours</th>
                    <th scope="col" class="amount">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  @for (line of part.lines; track line.box) {
                    <tr>
                      <th scope="row" class="details">{{ line.box }}</th>
                      <td class="amount" data-label="Theirs">{{ line.theirs }}</td>
                      <td class="amount" data-label="Ours">{{ line.ours }}</td>
                      <td class="amount" data-label="Difference">{{ line.difference }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
          }
          @for (note of view.notes; track note) {
            <p>{{ note }}</p>
          }
          @for (list of view.lists; track list.title) {
            <h3>{{ list.title }}</h3>
            <app-return-entries [entries]="list.entries" />
          }
        }
      }
    </div>
  `,
  styleUrl: './compare.css',
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      border-top: 1px solid var(--line);
      padding-top: var(--s4);
    }
    h3 {
      margin: 0;
    }
    input {
      width: 14rem;
      max-width: 100%;
    }
    details label {
      margin-top: var(--s3);
    }
    app-return-entries {
      align-self: stretch;
    }
  `,
})
export class CompareGstComponent {
  protected readonly store = new CompareGstStore(inject(API));
  protected readonly typed = boxes.filter(({ number }) => !calculated.has(number));
  protected readonly worked = boxes.filter(({ number }) => calculated.has(number));
  protected readonly needed = required;
  protected readonly label = periodLabel;
  protected readonly problem = reportProblem;
  protected readonly refusal = gstProblem;
  readonly #typed = new Map<string, string>();
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #today = signal('');

  protected readonly first = computed(() => {
    const now = this.store.periods();
    return now.kind === 'ready' ? firstEnded(now.periods, this.#today()) : '';
  });
  protected readonly shown = computed(() => {
    const step = this.store.run();
    return step.kind === 'compared' ? gstView(step.answer) : undefined;
  });

  constructor() {
    const session = inject(SESSION).state();
    this.#today.set(today(session.kind === 'signed-in' ? session.session.timeZone : 'UTC'));
    void this.store.load();
  }

  protected type(box: string, event: Event): void {
    this.#typed.set(box, (event.target as HTMLInputElement).value);
    this.store.forget();
  }

  protected async compare(event: Event, periodEnd: string): Promise<void> {
    event.preventDefault();
    await this.store.compare(periodEnd, typedBoxes(this.#typed));
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.outcome')?.focus(), { injector: this.#injector });
  }
}
