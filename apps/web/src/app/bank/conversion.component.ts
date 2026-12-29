import { afterNextRender, Component, ElementRef, inject, Injector, input, output, runInInjectionContext, type OnInit, type Signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { AddExchangeComponent } from '../books/add-exchange.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { FinalYearComponent } from '../final-year.ts';
import { pointsToExchange } from '../missing-role-texts.ts';
import { lookAgain } from '../look-again.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { RateLinkComponent } from '../rates/rate-link.component.ts';
import { API } from '../services.ts';
import { BookingComponent } from './booking.component.ts';
import type { ConversionPlan, ConversionSides } from './coding-api.ts';
import { exchangeText, stillWaiting } from './coding-texts.ts';
import { ConversionStore } from './conversion-state.ts';
import { apartText, madeRate, movedText, sideText } from './conversion-texts.ts';
import type { Line } from './entry-state.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-conversion',
  imports: [FinalYearComponent, RouterLink, BookingComponent, NoticeComponent, RateLinkComponent, ChartLinkComponent, AddExchangeComponent, SayDirective],
  template: `
    @let now = store.state();
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Looking for the other side…</p>
      }
      @case ('failed') {
        <app-notice wrong>{{ now.problems.join(' ') }}</app-notice>
        <p><button type="button" (click)="load()">Try again</button></p>
      }
      @case ('ready') {
        @if (now.sides.length) {
          <p>Which line in {{ name() }} is the other side?</p>
          <ul>
            @for (side of now.sides; track side.line) {
              <li>
                <button type="button" class="side" [attr.aria-pressed]="now.chosen === side.line" [disabled]="now.busy" (click)="choose(side.line)">{{ words(side) }}</button>
              </li>
            }
          </ul>
        }
        <p class="muted">
          @if (now.more) {
            Only the likeliest lines are listed. If yours is not among them, open it in {{ name() }} and choose this line from there.
          } @else {
            {{ now.sides.length ? 'Not listed? Then it is not in yet.' : 'The other side is not in yet: ' + name() + ' has no line it could be.' }}
            Leave this line as it is, and <a routerLink="/bank/imports" queryParamsHandling="preserve">take in the bank file of {{ name() }}</a>.
          }
          A line that is coded already is not listed: take its coding back first.
        </p>
        @if (now.problems.length) {
          <app-notice wrong>{{ said(now.problems, now.waiting).join(' ') }} <app-chart-link [said]="now.problems" /></app-notice>
          @if (needsExchange(now.problems)) {
            <app-add-exchange />
          }
        }
        @if (now.unrated; as missing) {
          <app-rate-link [currencies]="missing" [date]="line().date" />
        }
        @if (now.plan; as plan) {
          <div class="planned">
            <p appSay>{{ moved(plan) }}</p>
            <p class="muted" appSay>{{ made(plan) }}</p>
            @if (plan.rate; as rate) {
              <p class="muted" appSay>{{ valued(rate, plan) }}</p>
            }
          </div>
          @if (plan.apart; as days) {
            <app-notice>{{ apartText(days) }}</app-notice>
          }
          @if (plan.moved; as later) {
            <app-notice>
              @for (words of movedWords(later, plan.date); track $index) {
                <span>{{ words }}</span>
              }
            </app-notice>
          }
          <app-final-year [date]="plan.moved?.bookedOn ?? plan.date" />
          <app-booking caption="What will be booked" [entry]="plan.entry" [decimals]="line().decimals" />
        }
      }
    }
    <div class="actions">
      @if (now.kind === 'ready' && now.plan) {
        <button type="button" class="go book" [disabled]="now.busy" (click)="book()">{{ now.plan.moved ? 'Book on ' + movedDay(now.plan.moved.bookedOn) : 'Book' }}</button>
      }
      <ng-content />
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    p,
    ul {
      margin: 0;
    }
    ul {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--s2);
      padding: 0;
      list-style: none;
    }
    .side {
      text-align: left;
      overflow-wrap: anywhere;
    }
    .side[aria-pressed='true'] {
      border-color: var(--act);
      background: var(--act-pale);
    }
    app-notice span {
      display: block;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
    }
  `,
})
export class ConversionComponent implements OnInit {
  readonly line = input.required<Line>();
  readonly account = input.required<string>();
  readonly name = input.required<string>();
  readonly booked = output<'pending' | 'booked'>();
  protected store!: ConversionStore;
  protected readonly needsExchange = pointsToExchange;
  protected readonly movedWords = movedWords;
  protected readonly movedDay = movedDay;
  protected readonly apartText = apartText;
  protected readonly made = madeRate;
  readonly #api = inject(API);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  #gaveUp?: Signal<boolean>;

  ngOnInit(): void {
    this.store = new ConversionStore(this.#api, this.line().id, this.account());
    this.#gaveUp = runInInjectionContext(this.#injector, () => lookAgain(() => this.#waiting(), () => this.#askAgain()));
    this.load();
  }

  protected said(problems: readonly string[], waiting: boolean | undefined): readonly string[] {
    return stillWaiting(problems, waiting, !!this.#gaveUp?.());
  }

  #waiting(): boolean | undefined {
    const now = this.store.state();
    return now.kind !== 'ready' || now.busy ? undefined : !!now.waiting;
  }

  #askAgain(): void {
    const now = this.store.state();
    if (now.kind === 'ready' && now.chosen) void this.store.choose(now.chosen);
  }

  protected load(): void {
    void this.store.load();
  }

  protected choose(line: string): void {
    void this.store.choose(line).then(() => this.#focus('button.book'));
  }

  protected book(): void {
    void this.store.book().then((state) => (state ? this.booked.emit(state) : this.#focus('button.book')));
  }

  protected words(side: ConversionSides['sides'][number]): string {
    return sideText(side, new Date().getFullYear());
  }

  protected moved(plan: ConversionPlan): string {
    return movedText(plan, this.line().amount < 0n, this.name());
  }

  protected valued(rate: NonNullable<ConversionPlan['rate']>, plan: ConversionPlan): string {
    return exchangeText(rate, plan.bought.currency, plan.home, new Date().getFullYear());
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
