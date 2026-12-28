import { Component, computed, inject, input, output, signal, type OnChanges } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { API } from '../services.ts';
import { AmendmentStore } from './amendment-state.ts';
import { dayAfter, roundingBooked } from './filing-view.ts';
import { entryOf } from './return-view.ts';
import type { TaxReturnRecord } from '../../../../../libs/api/src/routes.ts';

const most = 1000;

@Component({
  selector: 'app-amendment',
  imports: [NoticeComponent],
  template: `
    @let found = store.untaken();
    @if (record().state === 'requested') {
      <h2 id="outcome">Record the outcome</h2>
      <p class="muted">Record what Inland Revenue answered. Declined entries can be put in another request.</p>
      <form aria-labelledby="outcome" (submit)="decide($event, accepted.checked, on.value)" (change)="accepting.set(accepted.checked)">
        <fieldset>
          <legend>Answer</legend>
          <label class="choice"><input #accepted type="radio" name="outcome" required /> Accepted</label>
          <label class="choice"><input type="radio" name="outcome" /> Declined</label>
        </fieldset>
        <label>
          Date of the answer
          <input #on type="date" required [min]="record().requestedOn" [max]="today()" />
        </label>
        @if (store.moved() || store.rounded()) {
          <app-notice>
            <span>If it is accepted:</span>
            @if (store.rounded()) {
              <span>{{ booked }}</span>
            }
            @if (store.moved(); as late) {
              @for (words of movedWords(late, record().period.end); track $index) {
                <span>{{ words }}</span>
              }
            }
          </app-notice>
        }
        <button type="submit" [disabled]="store.sending()">{{ store.sending() ? 'Recording…' : accepting() && store.moved() ? 'Record as accepted, booked on ' + movedDay(store.moved()!.bookedOn) : 'Record the outcome' }}</button>
      </form>
    } @else {
      <h2 id="amending">Amend this period</h2>
      <p class="muted">Ask Inland Revenue to amend the return first. Then record the request here with what it adds.</p>
      @if (found.kind !== 'ready') {
        <p><button type="button" [disabled]="found.kind === 'loading'" (click)="store.list(record().id)">{{ found.kind === 'loading' ? 'Reading…' : 'List what can be added' }}</button></p>
      } @else if (!items().length) {
        <p>Nothing dated in or before this period is left out of a return.</p>
      } @else {
        <form aria-labelledby="amending" (submit)="request($event, on.value, reference.value, note.value)">
          <fieldset>
            <legend>What the request adds</legend>
            @for (item of items(); track item.id) {
              <label class="choice check">
                <input type="checkbox" name="due" [value]="item.id" checked />
                <span class="what">{{ item.date }} {{ item.what }}<span class="muted">{{ item.kind }}</span></span>
                <span class="amount">{{ item.amount }}</span>
              </label>
            }
          </fieldset>
          @if (more()) {
            <p class="muted">The first {{ items().length }} are listed. The rest can go in a later request.</p>
          }
          <label>
            Date Inland Revenue got the request
            <input #on type="date" required [min]="first()" [max]="today()" />
          </label>
          <label>
            Reference (optional)
            <input #reference type="text" maxlength="100" autocomplete="off" />
          </label>
          <label>
            Note (optional)
            <textarea #note rows="2" maxlength="500"></textarea>
          </label>
          <button type="submit" [disabled]="store.sending()">{{ store.sending() ? 'Recording…' : 'Record the request' }}</button>
        </form>
      }
    }
    @if (store.problem(); as problem) {
      <app-notice wrong>{{ problem }}</app-notice>
    }
  `,
  styles: `
    :host {
      display: block;
      margin-top: var(--s6);
    }
    form {
      display: grid;
      gap: var(--s4);
      margin-top: var(--s3);
      justify-items: start;
    }
    fieldset {
      justify-self: stretch;
      margin: 0;
      padding: 0;
      border: 0;
    }
    label:not(.choice) {
      display: grid;
      gap: var(--s1);
      width: 100%;
      max-width: 24rem;
    }
    .choice {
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
    legend {
      padding: 0;
      font-weight: 600;
    }
    .what {
      flex: 1;
      overflow-wrap: anywhere;
    }
    .what .muted {
      display: block;
    }
    app-notice span {
      display: block;
    }
    .amount {
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class AmendmentComponent implements OnChanges {
  readonly record = input.required<TaxReturnRecord>();
  readonly today = input.required<string>();
  readonly currency = input.required<string>();
  readonly decimals = input.required<number>();
  readonly recorded = output<{ id: string; words: string }>();
  protected readonly store = new AmendmentStore(inject(API), () => this.currency());
  protected readonly accepting = signal(false);
  protected readonly booked = roundingBooked;
  protected readonly movedWords = movedWords;
  protected readonly movedDay = movedDay;
  protected readonly items = computed(() => {
    const found = this.store.untaken();
    return found.kind === 'ready' ? found.items.slice(0, most).map((item) => entryOf(item, this.decimals())) : [];
  });
  protected readonly more = computed(() => {
    const found = this.store.untaken();
    return found.kind === 'ready' && found.items.length > most;
  });
  protected readonly first = () => dayAfter(this.record().period.end);

  ngOnChanges(): void {
    if (this.record().state === 'requested') void this.store.plan(this.record().id);
  }

  protected async request(event: Event, requestedOn: string, reference: string, note: string): Promise<void> {
    event.preventDefault();
    const dueIds = new FormData(event.target as HTMLFormElement).getAll('due').map(String);
    const { id, period } = this.record();
    const asked = { dueIds, requestedOn, ...(reference.trim() && { reference: reference.trim() }), ...(note.trim() && { note: note.trim() }) };
    const request = await this.store.request(id, period.end, asked);
    if (request) this.recorded.emit({ id: request, words: 'The request is recorded. Record its outcome here when Inland Revenue answers.' });
  }

  protected async decide(event: Event, accepted: boolean, decidedOn: string): Promise<void> {
    event.preventDefault();
    const { id } = this.record();
    if (await this.store.decide(id, { outcome: accepted ? 'accepted' : 'declined', decidedOn })) this.recorded.emit({ id, words: 'The outcome is recorded.' });
  }
}
