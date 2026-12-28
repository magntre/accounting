import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output, type OnInit } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { codesFor, currenciesFor, started, stillNeeded, typedTotal } from './bill-draft.ts';
import { BillFilesComponent } from './bill-files.component.ts';
import { BillFormStore } from './bill-form-state.ts';
import { BillLinesComponent } from './bill-lines.component.ts';
import type { Turn } from './receipts-state.ts';
import { mayApprove, mayDiscard } from './draft-view.ts';

@Component({
  selector: 'app-bill-form',
  imports: [BillFilesComponent, BillLinesComponent, NoticeComponent, PageComponent, RouterLink],
  host: { '(window:beforeunload)': 'unload($event)' },
  template: `
    @let now = store.opened();
    @let text = store.text();
    @let saving = store.saving();
    @let draft = id;
    @let turn = queued();
    <app-page [heading]="turn ? 'Receipt ' + turn.at + ' of ' + turn.of : draft ? 'Change a draft bill' : 'New bill'">
      @if (turn) {
        <button back type="button" class="quiet" [disabled]="saving.kind === 'sending'" (click)="stop()">Stop writing up</button>
      } @else if (draft) {
        <a back [routerLink]="['/purchases/bills/drafts', draft]"><span aria-hidden="true">‹</span> Draft</a>
      } @else {
        <a back routerLink="/purchases/bills"><span aria-hidden="true">‹</span> Bills</a>
      }
      <p say class="muted">Saved as a draft. Nothing is in the books until it is approved.</p>
      @if (!mayWrite()) {
        <app-notice wrong>You are not allowed to enter bills.</app-notice>
      } @else if (now.kind === 'loading') {
        <p class="muted" role="status">Loading…</p>
      } @else if (now.kind === 'closed') {
        <app-notice>{{ now.words }} <a routerLink="/purchases/bills" [queryParams]="{ show: 'all' }">All bills</a></app-notice>
        @if (turn) {
          <button type="button" (click)="skipped.emit()">Next receipt</button>
        }
      } @else if (now.kind === 'failed') {
        <app-notice wrong>{{ now.words }}</app-notice>
        <button type="button" (click)="load()">Try again</button>
        @if (turn) {
          <button type="button" class="quiet" (click)="skipped.emit()">Skip this one</button>
        }
      } @else if (choices(); as codes) {
        <div [class.beside]="draft">
        <div>
        <form aria-label="Bill" novalidate (submit)="$event.preventDefault(); save()">
          <fieldset class="bare" [disabled]="saving.kind === 'sending'">
            <div class="fields">
              <label class="wide">Supplier <input #supplier name="supplier" maxlength="200" autocomplete="off" list="suppliers" [value]="text.supplier" (input)="store.supplier(supplier.value)" (change)="store.chosen()" /></label>
              <datalist id="suppliers">
                @for (name of store.suppliers(); track $index) {
                  <option [value]="name"></option>
                }
              </datalist>
              <label>Bill number, if there is one <input #number name="number" maxlength="50" autocomplete="off" [value]="text.number" (input)="store.change({ number: number.value })" /></label>
              <label>Bill date <input #date name="date" type="date" [value]="text.date" (change)="store.date(date.value)" /></label>
              <label>Due date, if any <input #due name="dueDate" type="date" [value]="text.dueDate" (change)="store.change({ dueDate: due.value })" /></label>
              <label>
                Currency
                <select #currency name="currency" (change)="store.change({ currency: currency.value })">
                  @for (each of currencies(); track each) {
                    <option [value]="each" [selected]="each === text.currency">{{ each }}</option>
                  }
                </select>
              </label>
              <label>Reference <input #reference name="reference" maxlength="100" autocomplete="off" [value]="text.reference" (input)="store.change({ reference: reference.value })" /></label>
              <label class="wide">Note <input #note name="note" maxlength="500" autocomplete="off" [value]="text.note" (input)="store.change({ note: note.value })" /></label>
            </div>
            <p class="muted">Write amounts in {{ text.currency }} as they are on the bill{{ codes.registered ? ', with any GST' : '' }}.</p>
            @if (foreign()) {
              <p class="muted">The books keep it in {{ home() }} at the exchange rate of the bill date.{{ codes.registered ? ' Choose Purchase with GST only if the bill charges New Zealand GST.' : '' }}</p>
            }
            @if (store.last(); as last) {
              <p>
                <button type="button" class="quiet" data-last (click)="store.useLast()">Use what {{ last.number ? 'bill ' + last.number : 'the last bill' }} used: account {{ last.account }} {{ last.accountName }}{{ codes.registered ? ' and its GST code' : '' }}</button>
              </p>
            }
            <app-bill-lines [lines]="text.lines" [choices]="codes" (changed)="store.line($event.key, $event.change)" (added)="addLine()" (removed)="removeLine($event)" />
            <p class="total">Total {{ text.currency }} <strong>{{ total() }}</strong></p>
          </fieldset>
          @if (saving.kind === 'writing' && saving.problem) {
            <app-notice wrong>{{ saving.problem }}</app-notice>
          }
          @if (saving.kind === 'writing' && saving.saved) {
            <p><a [routerLink]="['/purchases/bills/drafts', saving.saved]">Open what was saved</a></p>
          }
          @if (needed().length) {
            <p class="muted">You can save it unfinished. Before it can be approved it needs {{ needed().join('; ') }}.</p>
          }
          @if (!draft) {
            <p class="muted">You can attach the file on the next page.</p>
          }
          <div class="bar">
            <button class="go" type="submit" [disabled]="saving.kind === 'sending'">{{ turn ? (turn.at < turn.of ? 'Save and next receipt' : 'Save and finish') : draft ? 'Save changes' : approves() ? 'Save and look at it' : 'Save draft' }}</button>
            @if (turn) {
              <button type="button" class="quiet" [disabled]="saving.kind === 'sending'" (click)="skip()">Skip this one</button>
            } @else if (draft) {
              <a [routerLink]="['/purchases/bills/drafts', draft]">Cancel</a>
            }
          </div>
        </form>
        </div>
        @if (draft) {
          <app-bill-files [id]="draft" />
        }
        </div>
      }
    </app-page>
  `,
  styleUrl: './bill-form.css',
})
export class BillFormComponent implements OnInit {
  readonly queued = input<Turn>();
  readonly saved = output<boolean>();
  readonly skipped = output<void>();
  readonly stopped = output<void>();
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #api = inject(API);
  readonly #param = inject(ActivatedRoute).snapshot.paramMap.get('id');
  protected id: string | null = null;
  protected store!: BillFormStore;

  readonly #permissions = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.permissions : undefined;
  });
  protected readonly mayWrite = computed(() => mayDiscard(this.#permissions()));
  protected readonly approves = computed(() => mayApprove(this.#permissions()));

  protected readonly home = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.currency : '';
  });
  protected readonly foreign = computed(() => this.store.text().currency !== this.home());
  protected readonly currencies = computed(() => currenciesFor(this.home()));
  protected readonly choices = computed(() => {
    const now = this.store.opened();
    return now.kind === 'ready' ? codesFor(now.choices, this.foreign()) : undefined;
  });
  protected readonly total = computed(() => typedTotal(this.store.text().lines, this.store.decimals));

  protected readonly needed = computed(() => {
    const choices = this.choices();
    return choices && started(this.store.text()) ? stillNeeded(this.store.text(), choices, this.store.decimals) : [];
  });

  ngOnInit(): void {
    this.id = this.queued()?.draft ?? this.#param;
    this.store = this.id ? new BillFormStore(this.#api, this.id, true) : new BillFormStore(this.#api);
    void this.load();
  }

  protected async load(): Promise<void> {
    const now = this.#session.state();
    if (now.kind !== 'signed-in') return;
    const { currency, decimals, timeZone } = now.session;
    await this.store.load({ currency, decimals, today: today(timeZone) });
    if (this.queued()) this.#focus(this.store.opened().kind === 'ready' ? '[name="supplier"]' : 'h1');
  }

  mayLeave(): boolean {
    return !this.store.changed() || confirm('What you typed is not saved. Go on without it?');
  }

  protected skip(): void {
    if (this.mayLeave()) this.skipped.emit();
  }

  protected stop(): void {
    if (this.mayLeave()) this.stopped.emit();
  }

  protected unload(event: Event): void {
    if (this.store.changed()) event.preventDefault();
  }

  protected addLine(): void {
    const key = this.store.addLine();
    this.#focus(`[data-line="${key}"]`);
  }

  protected removeLine(key: number): void {
    this.store.removeLine(key);
    this.#focus('[data-add]');
  }

  protected async save(): Promise<void> {
    const id = await this.store.save();
    if (!id) return;
    if (this.queued()) this.saved.emit(!this.needed().length && !!this.choices());
    else await this.#router.navigate(['/purchases/bills/drafts', id]);
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
