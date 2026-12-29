import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, type OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { BillLinesComponent } from './bill-lines.component.ts';
import { mayDiscard } from './draft-view.ts';
import { RepeatFormStore, focusAfterSave } from './repeat-form-state.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-repeat-form',
  imports: [BillLinesComponent, NoticeComponent, PageComponent, RouterLink, SayDirective],
  template: `
    @let now = store.opened();
    @let text = store.text();
    @let step = store.step();
    <app-page [heading]="id() ? 'Change a repeating bill' : 'New repeating bill'">
      <a back routerLink="/purchases/bills" [queryParams]="{ show: 'repeats' }"><span aria-hidden="true">‹</span> Bills</a>
      @if (!mayChange()) {
        <app-notice wrong>You are not allowed to change repeating bills.</app-notice>
      } @else if (now.kind === 'loading') {
        <p class="muted" role="status">Loading…</p>
      } @else if (now.kind === 'failed') {
        <app-notice wrong>{{ now.words }}</app-notice>
        <button type="button" (click)="load()">Try again</button>
      } @else if (now.kind === 'closed') {
        <p appSay>{{ now.words }}</p>
      } @else {
        <form aria-label="Repeating bill" novalidate (submit)="$event.preventDefault(); save()">
          <fieldset class="bare" [disabled]="step.kind === 'sending'">
            <div class="fields">
              <label class="wide">Supplier <input #supplier name="supplier" maxlength="200" autocomplete="off" [value]="text.supplier" (input)="store.change({ supplier: supplier.value })" /></label>
              <label>Every how many months <input #every name="everyMonths" inputmode="numeric" [value]="text.everyMonths" (input)="store.change({ everyMonths: every.value })" /></label>
              <label>First date <input #first name="first" type="date" [value]="text.first" (change)="store.first(first.value)" /></label>
              <label>Day of the month <input #day name="day" inputmode="numeric" [value]="text.day" (input)="store.change({ day: day.value })" /></label>
              <label>Last date, if it ends <input #last name="last" type="date" [value]="text.last" (change)="store.change({ last: last.value })" /></label>
              <label>Days to pay <input #due name="dueDays" inputmode="numeric" [value]="text.dueDays" (input)="store.change({ dueDays: due.value })" /></label>
              <label>Reference <input #reference name="reference" maxlength="100" autocomplete="off" [value]="text.reference" (input)="store.change({ reference: reference.value })" /></label>
              <label class="wide">Note <input #note name="note" maxlength="500" autocomplete="off" [value]="text.note" (input)="store.change({ note: note.value })" /></label>
            </div>
            <p class="muted">Amounts are in {{ text.currency }}{{ now.choices.registered ? ' and include their GST' : '' }}. A bill for the 31st is dated on the last day of a shorter month.</p>
            <app-bill-lines [lines]="text.lines" [choices]="now.choices" (changed)="store.line($event.key, $event.change)" (added)="addLine()" (removed)="removeLine($event)" />
          </fieldset>
          @if (step.kind === 'writing' && step.problem) {
            <app-notice wrong>{{ step.problem }}</app-notice>
          }
          @if (step.kind === 'asking') {
            <div class="asking" role="group" aria-label="Drafts due already">
              <p>The first date is past. {{ step.drafts === 1 ? '1 draft is' : step.drafts + ' drafts are' }} due already, and will be in Drafts within about an hour. Nothing is booked until you approve them.</p>
              <div class="bar">
                <button type="button" data-past (click)="save(true)">Save, and make {{ step.drafts === 1 ? 'the draft' : 'the ' + step.drafts + ' drafts' }}</button>
                <button type="button" class="quiet" data-back (click)="back()">Change the dates</button>
              </div>
            </div>
          } @else {
            <div class="bar">
              <button class="go" type="submit" [disabled]="step.kind === 'sending'">{{ id() ? 'Save changes' : 'Save' }}</button>
            </div>
          }
        </form>
      }
    </app-page>
  `,
  styleUrl: './bill-form.css',
})
export class RepeatFormComponent implements OnInit {
  readonly id = input<string>();
  readonly from = input<string>();
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new RepeatFormStore(inject(API));

  protected readonly mayChange = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayDiscard(now.session.permissions);
  });

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    const now = this.#session.state();
    if (now.kind !== 'signed-in') return;
    const { currency, decimals, timeZone } = now.session;
    void this.store.load({ id: this.id(), from: this.from() }, { currency, decimals, today: today(timeZone) });
  }

  protected addLine(): void {
    const key = this.store.addLine();
    this.#focus(`[data-line="${key}"]`);
  }

  protected removeLine(key: number): void {
    this.store.removeLine(key);
    this.#focus('[data-add]');
  }

  protected back(): void {
    this.store.back();
    this.#focus('[name="first"]');
  }

  protected async save(past = false): Promise<void> {
    if (await this.store.save(past)) {
      await this.#router.navigate(['/purchases/bills'], { queryParams: { show: 'repeats' } });
      return;
    }
    const next = focusAfterSave(this.store.step());
    if (next) this.#focus(next);
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
