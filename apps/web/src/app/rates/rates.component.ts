import { Component, ElementRef, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { currenciesFor } from '../documents/bill-draft.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { RateLoadComponent } from './rate-load.component.ts';
import type { NewRate } from './rates-api.ts';
import { RatesStore } from './rates-state.ts';
import { written } from './rates-texts.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-rates',
  imports: [NoticeComponent, PageComponent, RateLoadComponent, SayDirective],
  template: `
    @let now = store.shown();
    <app-page heading="Exchange rates">
      <p say class="muted">What a foreign currency was worth on a day. A bill in that currency is booked at the rate of its date, or of one of the few days before it.</p>
      <div bar class="bar no-print">
        <label>
          Currency
          <select #currency [disabled]="store.busy()" (change)="choose(currency.value)">
            @for (each of currencies; track each) {
              <option [value]="each" [selected]="each === store.currency()">{{ each }}</option>
            }
          </select>
        </label>
      </div>
      @if (session.may('rates.import')) {
        <form novalidate aria-labelledby="add" (submit)="add($event, day, rate, way.value, source.value)" (input)="store.forget()">
          <h2 id="add">Add a {{ store.currency() }} rate</h2>
          <div class="fields">
            <label>Day <input #day type="date" [max]="session.today()" [value]="asked" /></label>
            <label>Rate <input #rate name="rate" class="figure" inputmode="decimal" autocomplete="off" /></label>
            <label>
              Written as
              <select #way>
                <option value="home_per_foreign">{{ home }} for 1 {{ store.currency() }}</option>
                <option value="foreign_per_home">{{ store.currency() }} for 1 {{ home }}</option>
              </select>
            </label>
            <label>Where it is from <input #source maxlength="200" autocomplete="off" /></label>
          </div>
          @if (store.problem()) {
            <app-notice wrong>{{ store.problem() }}</app-notice>
          }
          <p class="actions">
            <button type="submit" class="go" [disabled]="store.busy()">Add rate</button>
            @if (store.anyway(); as entry) {
              <button type="button" [disabled]="store.busy()" (click)="confirm(entry, rate)">It is right: add it</button>
            }
          </p>
        </form>
      }
      @if (session.may('rates.import')) {
        <app-rate-load [home]="home" (changed)="store.load()" />
      }
      @if (store.said()) {
        <p appSay>{{ store.said() }}</p>
      }
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          <app-notice wrong>We could not read the rates.</app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          @if (now.rates.length) {
            <table class="rows">
              <caption class="muted">{{ store.currency() }} rates, newest first</caption>
              <thead>
                <tr><th scope="col" class="day">Day</th><th scope="col" class="amount">Rate</th><th scope="col" class="from">Where it is from</th></tr>
              </thead>
              <tbody>
                @for (each of now.rates; track each.date) {
                  <tr><td class="day">{{ dayName(each.date) }}</td><td class="amount">{{ said(each) }}</td><td class="from">{{ each.source }}</td></tr>
                }
              </tbody>
            </table>
            @if (store.olderFailed()) {
              <app-notice wrong>The older rates could not be read. Try again.</app-notice>
            }
            @if (now.next) {
              <p><button type="button" (click)="store.older()">Show older rates</button></p>
            }
          } @else {
            <p class="muted">No {{ store.currency() }} rate has been added yet.</p>
          }
        }
      }
    </app-page>
  `,
  styles: `
    app-rate-load {
      display: block;
      margin-bottom: var(--s4);
      max-width: 44rem;
    }
    form {
      display: grid;
      gap: var(--s3);
      margin-bottom: var(--s4);
      max-width: 44rem;
    }
    h2,
    p {
      margin: 0;
    }
    .fields {
      display: grid;
      gap: var(--s3);
      grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
    }
    label {
      display: grid;
      gap: var(--s1);
      align-content: start;
    }
    .from {
      width: 100%;
      overflow-wrap: anywhere;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
    .figure {
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class RatesComponent {
  protected readonly session = journalSession();
  private readonly page = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly store = new RatesStore(inject(API));
  protected readonly home = this.session.currency();
  protected readonly currencies = currenciesFor(this.home).slice(1);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  protected readonly asked = this.query.get('date') ?? this.session.today();

  constructor() {
    const wanted = this.query.get('currency') ?? '';
    void this.store.choose(this.currencies.includes(wanted) ? wanted : this.currencies[0]!);
  }

  protected choose(currency: string): void {
    const field = this.page.nativeElement.querySelector<HTMLInputElement>('input[name=rate]');
    if (field) field.value = '';
    void this.store.choose(currency);
  }

  protected said(rate: { currency: string; quote: NewRate['quote']; rate: string }): string {
    return written(rate, this.home);
  }

  protected dayName(date: string): string {
    return formatDay(date, 0);
  }

  protected async add(event: Event, day: HTMLInputElement, rate: HTMLInputElement, way: string, source: string): Promise<void> {
    event.preventDefault();
    const quote = way === 'foreign_per_home' ? way : 'home_per_foreign';
    const entry: NewRate = { currency: this.store.currency(), date: day.value, quote, rate: rate.value.trim(), source: source.trim() };
    if (await this.store.add(entry)) rate.value = '';
  }

  protected async confirm(entry: NewRate, rate: HTMLInputElement): Promise<void> {
    if (await this.store.add(entry, true)) rate.value = '';
  }
}
