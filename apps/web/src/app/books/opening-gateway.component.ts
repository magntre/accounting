import { Component, computed, input, output } from '@angular/core';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import type { Money } from './opening-file.ts';
import { gatewayCurrencies, heldAt, worthWritten, type Answer, type Boxes } from './opening-gateway.ts';
import { OpeningRateComponent } from './opening-rate.component.ts';
import { rateSaid, ratesAt } from './opening-rates.ts';

let questions = 0;

const called: Readonly<Record<string, readonly [string, string]>> = { USD: ['US dollars held', 'the US dollars'], EUR: ['Euros held', 'the euros'] };

@Component({
  selector: 'app-opening-gateway',
  imports: [NoticeComponent, OpeningRateComponent],
  template: `
    <fieldset>
      <legend>Did {{ name() }} hold US dollars or euros on {{ day() }}?</legend>
      <p class="muted">Its balance is {{ figure(row()) }} {{ money().currency }}.</p>
      <label class="check"><input type="radio" [name]="group" [checked]="answer().held === false" [disabled]="busy()" (change)="say(false)" /> No</label>
      <label class="check"><input type="radio" [name]="group" [checked]="answer().held === true" [disabled]="busy()" (change)="say(true)" /> Yes</label>
      @if (answer().held) {
        @for (currency of currencies; track currency) {
          <div class="pair">
            <label>
              {{ called[currency][0] }}
              <input #amount inputmode="decimal" autocomplete="off" [disabled]="busy()" [value]="answer().boxes?.[currency]?.amount ?? ''" (input)="write(currency, { amount: amount.value })" />
            </label>
            <label>
              What {{ called[currency][1] }} were worth in {{ money().currency }}
              <input #worth inputmode="decimal" autocomplete="off" [disabled]="busy()" [value]="worthOf(currency)" (input)="write(currency, { worth: worth.value })" />
            </label>
          </div>
          @if (rateOf(currency); as said) {
            <app-opening-rate [said]="said" />
          }
        }
        @if (held().parts.length) {
          @if (over()) {
            <app-notice wrong>What they were worth comes to more than {{ figure(row()) }} {{ money().currency }}.</app-notice>
          } @else {
            <p>Left in {{ money().currency }}: {{ figure(held().left) }}</p>
          }
        }
      }
    </fieldset>
  `,
  styles: `
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      min-width: 0;
    }
    input {
      max-width: 100%;
    }
    p {
      margin: 0;
    }
  `,
})
export class OpeningGatewayComponent {
  readonly name = input.required<string>();
  readonly row = input.required<bigint>();
  readonly money = input.required<Money>();
  readonly date = input('');
  readonly day = input.required<string>();
  readonly answer = input<Answer>({});
  readonly busy = input(false);
  readonly answered = output<Answer>();
  protected readonly group = `gateway-held-${(questions += 1)}`;
  protected readonly currencies = gatewayCurrencies;
  protected readonly called = called;
  protected readonly held = computed(() => heldAt(this.answer(), this.row(), this.money()));
  protected readonly over = computed(() => this.held().left < 0n);
  readonly #rates = ratesAt(
    () => this.date(),
    () => gatewayCurrencies,
  );

  protected figure(minor: bigint): string {
    return formatFigure(String(minor), this.money().decimals);
  }

  protected worthOf(currency: string): string {
    return worthWritten(this.answer(), currency, this.row(), this.money());
  }

  protected rateOf(currency: string) {
    const part = this.held().parts.find((each) => each.currency === currency);
    return part ? rateSaid(part.worth, part.amount, currency, this.#rates(), this.money()) : null;
  }

  protected say(held: boolean): void {
    this.answered.emit({ ...this.answer(), held });
  }

  protected write(currency: string, typed: Boxes): void {
    const { boxes = {} } = this.answer();
    this.answered.emit({ ...this.answer(), boxes: { ...boxes, [currency]: { ...boxes[currency], ...typed } } });
  }
}
