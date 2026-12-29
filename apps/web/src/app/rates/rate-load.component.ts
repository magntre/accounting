import { Component, computed, inject, input, output, signal } from '@angular/core';
import { dateFormats } from '../../../../../libs/api/src/bank-text.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';
import { ColumnChooserComponent } from '../bank/column-chooser.component.ts';
import { fileRows, type FileRow } from '../bank/file-columns.ts';
import { largestFile } from '../books/books-api.ts';
import { API } from '../services.ts';
import { chosenAt, firstChoice, isOurFile, ourFile, readRates, rowReason, unfinished, unread, type Choice, type ReadRate, type Way } from './rate-file.ts';
import { RateLoadStore } from './rate-load-state.ts';
import { bigChange, loaded, loadLabel, notLoaded, wouldLoad, written } from './rates-texts.ts';

const shownRates = 100;

@Component({
  selector: 'app-rate-load',
  imports: [ColumnChooserComponent, NoticeComponent, SayDirective],
  template: `
    @let step = store.state();
    @let busy = step.kind === 'checking' || step.kind === 'loading';
    <details>
      <summary>Load rates from a file</summary>
      <form novalidate (submit)="check($event)">
        <fieldset class="all" [disabled]="busy">
          <label>
            Rate file (CSV)
            <input #chosen type="file" accept=".csv,text/csv" (change)="choose(chosen)" />
          </label>
          <p class="muted">A date, a currency and a rate on each row, under a row of headings. Checking changes nothing.</p>
          @if (refused(); as what) {
            <app-notice wrong>{{ what }}</app-notice>
          }
          @if (rows(); as file) {
            @let now = choice()!;
            @let read = rates();
            @if (!ours()) {
              <app-column-chooser [rows]="file" [at]="now.at" [columns]="columns" [chosen]="now" (headingsOn)="headingsOn($event)" (picked)="set($event.key, $event.column)" />
              <label>
                Dates are written
                <select #format (change)="set('format', format.value)">
                  @for (each of formats; track each) {
                    <option [value]="each" [selected]="each === now.format">{{ each }}</option>
                  }
                </select>
              </label>
              @if (read[0]; as first) {
                <fieldset>
                  <legend>Which way round are the rates?</legend>
                  <p>Row {{ first.row }} of your file says {{ first.currency }} {{ first.rate }} on {{ dayName(first.date) }}. That means:</p>
                  @for (way of ways; track way) {
                    <label class="tick check">
                      <input type="radio" name="way" [value]="way" [checked]="now.way === way" (change)="set('way', way)" />
                      {{ written(first.currency, { quote: way, rate: first.rate }) }}
                    </label>
                  }
                </fieldset>
              }
              <label>Where the rates are from <input #source maxlength="200" autocomplete="off" [value]="now.source" (input)="set('source', source.value)" /></label>
            }
            @if (read.length) {
              <div class="sample" tabindex="0" role="region" aria-label="Rates as read">
                <table class="rows">
                  <caption class="muted">{{ read.length }} read from the file</caption>
                  <thead>
                    <tr><th scope="col">Row</th><th scope="col">Day</th><th scope="col">Currency</th><th scope="col">Rate</th></tr>
                  </thead>
                  <tbody>
                    @for (each of read.slice(0, shown); track each.row) {
                      <tr><td>{{ each.row }}</td><td>{{ dayName(each.date) }}</td><td>{{ each.currency }}</td><td>{{ said(each) }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
              @if (read.length > shown) {
                <p class="muted">The first {{ shown }} are shown.</p>
              }
            }
            @if (missing(); as what) {
              <p class="muted" appSay>{{ what }}</p>
            }
            <button type="submit" [disabled]="!!missing()">Check file</button>
          }
        </fieldset>
      </form>
      <div class="outcome">
        @switch (step.kind) {
          @case ('checking') {
            <p class="muted" role="status">Checking the file…</p>
          }
          @case ('loading') {
            <p class="muted" role="status">Loading the rates…</p>
          }
          @case ('checked') {
            <app-notice>{{ would(step.result) }}</app-notice>
            @if (step.result.replaces.length) {
              <ul class="replaced" aria-label="Rates that would be replaced">
                @for (each of step.result.replaces; track each.currency + each.date) {
                  <li>{{ dayName(each.date) }}: {{ written(each.currency, each.was) }} now, {{ written(each.currency, each) }} in the file.</li>
                }
              </ul>
            }
            @if (step.result.added) {
              <button class="go" type="button" (click)="load()">{{ label(step.result) }}</button>
            }
          }
          @case ('loaded') {
            <p appSay>{{ done(step.result) }}</p>
          }
          @case ('failed') {
            <app-notice wrong>{{ problem(step.step, step.error) }}</app-notice>
            @if (step.error.details.length) {
              @let listed = big(step.error) ? step.error.details : step.error.details.slice(0, 20);
              <ul>
                @for (detail of listed; track $index) {
                  <li>{{ reason(detail) }}</li>
                }
              </ul>
              @if (step.error.details.length > listed.length) {
                <p>And {{ step.error.details.length - listed.length }} more.</p>
              }
            }
            @if (big(step.error)) {
              <button type="button" (click)="store.check(step.file, true)">They are right: go on</button>
            }
          }
        }
      </div>
    </details>
  `,
  styles: `
    summary {
      min-height: var(--control);
      cursor: pointer;
      color: var(--act);
    }
    form,
    .outcome,
    fieldset {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    .all {
      display: contents;
    }
    .outcome:not(:empty) {
      margin-top: var(--s3);
    }
    app-column-chooser {
      align-self: stretch;
    }
    p,
    ul {
      margin: 0;
    }
    .sample {
      align-self: stretch;
      max-height: 20rem;
      overflow: auto;
    }
  `,
})
export class RateLoadComponent {
  readonly home = input.required<string>();
  readonly changed = output<void>();
  protected readonly store = new RateLoadStore(inject(API));
  protected readonly formats = dateFormats;
  protected readonly ways: readonly Way[] = ['home_per_foreign', 'foreign_per_home'];
  protected readonly shown = shownRates;
  protected readonly columns = [
    { key: 'date', label: 'Date column' },
    { key: 'currency', label: 'Currency column' },
    { key: 'rate', label: 'Rate column' },
  ] as const;
  protected readonly would = wouldLoad;
  protected readonly label = loadLabel;
  protected readonly done = loaded;
  protected readonly problem = notLoaded;
  protected readonly big = bigChange;
  protected readonly rows = signal<readonly FileRow[] | null>(null);
  protected readonly choice = signal<Choice | undefined>(undefined);
  protected readonly refused = signal<string | null>(null);
  protected readonly ours = computed(() => isOurFile(this.rows() ?? []) && this.choice()?.at === 0);
  protected readonly rates = computed(() => (this.rows() ? readRates(this.rows()!, this.choice()!) : []));
  protected readonly missing = computed(() => (this.rows() ? unfinished(this.rows()!, this.choice()!) : null));
  #sent: readonly ReadRate[] = [];
  #picked = 0;

  protected async choose(chosen: HTMLInputElement): Promise<void> {
    const picked = ++this.#picked;
    this.store.forget();
    this.rows.set(null);
    this.refused.set(null);
    const file = chosen.files?.[0];
    if (!file) return;
    if (file.size > largestFile) return this.refused.set('The file is over 256 KB, the most a rate file can be. Nothing was sent.');
    const bytes = await file.arrayBuffer().catch(() => null);
    if (picked !== this.#picked) return;
    const rows = bytes && fileRows(new Uint8Array(bytes));
    this.refused.set(unread(rows));
    if (!rows) return;
    this.choice.set(firstChoice(rows, this.choice()));
    this.rows.set(rows);
  }

  protected headingsOn(at: number): void {
    this.choice.set(chosenAt(this.rows()!, at, this.choice()));
    this.store.forget();
  }

  protected set(key: keyof Choice, value: string): void {
    this.choice.update((now) => ({ ...now!, [key]: value }));
    this.store.forget();
  }

  protected async check(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.rows() || this.missing()) return;
    this.#sent = this.rates();
    await this.store.check(ourFile(this.#sent));
  }

  protected async load(): Promise<void> {
    await this.store.load();
    this.changed.emit();
  }

  protected reason(detail: Parameters<typeof rowReason>[0]): string {
    return rowReason(detail, this.#sent);
  }

  protected dayName(date: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? formatDay(date, 0) : date;
  }

  protected written(currency: string, { quote, rate }: { quote: Way; rate: string }): string {
    return written({ currency, quote, rate }, this.home());
  }

  protected said({ currency, quote, rate }: ReadRate): string {
    return quote === 'home_per_foreign' || quote === 'foreign_per_home' ? this.written(currency, { quote, rate }) : rate;
  }
}
