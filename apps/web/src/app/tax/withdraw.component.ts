import { afterNextRender, Component, inject, Injector, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { movedDay } from '../moved-words.ts';
import { API } from '../services.ts';
import { NoAuthenticatorComponent } from '../settings/no-authenticator.component.ts';
import { WithdrawStore } from './withdraw-state.ts';
import type { TaxReturnRecord } from '../../../../../libs/api/src/routes.ts';

@Component({
  selector: 'app-withdraw',
  imports: [NoAuthenticatorComponent, NoticeComponent, RouterLink],
  template: `
    @if (record().state === 'filed') {
      <details>
        <summary>Withdraw a return recorded by mistake</summary>
        <p>
          Only for a return that was never sent, or sent with other figures or on another day. If you sent exactly these figures and they
          were wrong, do not withdraw it: ask for an amendment instead, under <strong>Amend this period</strong> above.
        </p>
        <p>It stays listed as withdrawn, and its entries can go in a return again. Payments coded to GST stay as they are.</p>
        <form #form (submit)="withdraw($event, never.checked, reason.value, code)">
          <fieldset>
            <legend>What happened</legend>
            <label class="check"><input #never type="radio" name="was" required (change)="answer.set('never_sent')" /> It was never sent</label>
            @if (answer() === 'never_sent') {
              <p class="muted">Record it again once you have sent it.</p>
            }
            <label class="check"><input type="radio" name="was" (change)="answer.set('sent_differently')" /> It was sent with other figures, or on another day</label>
            @if (answer() === 'sent_differently') {
              <p class="muted">
                You can then record it again. The figures come from your books. If what you sent is right and the books are wrong, put the
                books right first and record it then. If the books are right and what you sent is not, ask Inland Revenue to amend your return
                to these figures, and record it here once you have. Write in the note what you sent first.
              </p>
            }
          </fieldset>
          <label>Why is it being withdrawn? <input #reason maxlength="200" required autocomplete="off" /></label>
          <label>Code from your authenticator app <input #code inputmode="numeric" autocomplete="one-time-code" maxlength="12" required /></label>
          @if (store.problem(); as problem) {
            <app-notice wrong>{{ problem }}</app-notice>
          }
          <app-no-authenticator />
          <button type="submit" [disabled]="store.sending()">{{ store.sending() ? 'Withdrawing…' : store.bookOn() ? 'Withdraw, booked on ' + movedDay(store.bookOn()!) : 'Withdraw the return' }}</button>
        </form>
      </details>
    } @else if (record().state === 'withdrawn') {
      <p>This return is withdrawn. <a routerLink="/tax/return">Record the period again under GST return</a>.</p>
      @if (record().was === 'never_sent') {
        <p class="muted">Record it again once you have sent it.</p>
      } @else if (record().was === 'sent_differently') {
        <p class="muted">
          The figures come from your books. If what you sent is right and the books are wrong, put the books right first and record it
          then. If the books are right and what you sent is not, ask Inland Revenue to amend your return to these figures, and record it
          here once you have. Write in the note what you sent first.
        </p>
      }
    }
  `,
  styles: `
    :host {
      display: block;
      margin-top: var(--s6);
    }
    summary {
      cursor: pointer;
      padding: var(--s2) 0;
    }
    p {
      margin-block: 0 var(--s3);
    }
    form {
      display: grid;
      gap: var(--s4);
      justify-items: start;
    }
    fieldset {
      justify-self: stretch;
      max-width: 24rem;
    }
    label:not(.check) {
      display: grid;
      gap: var(--s1);
      width: 100%;
      max-width: 24rem;
    }
  `,
})
export class WithdrawComponent {
  readonly record = input.required<TaxReturnRecord>();
  readonly currency = input.required<string>();
  readonly timeZone = input.required<string>();
  readonly recorded = output<{ id: string; words: string }>();
  readonly #injector = inject(Injector);
  protected readonly store = new WithdrawStore(inject(API), () => this.currency(), () => this.timeZone());
  protected readonly movedDay = movedDay;
  protected readonly answer = signal<'never_sent' | 'sent_differently' | undefined>(undefined);

  protected async withdraw(event: Event, neverSent: boolean, reason: string, code: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const { id } = this.record();
    if (await this.store.withdraw(id, { was: neverSent ? 'never_sent' : 'sent_differently', reason }, code.value)) return this.recorded.emit({ id, words: 'The return is withdrawn.' });
    code.value = '';
    afterNextRender(() => code.focus(), { injector: this.#injector });
  }
}
