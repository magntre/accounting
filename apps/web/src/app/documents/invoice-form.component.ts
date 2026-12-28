import { Component, computed, inject, signal, type OnInit } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { typedTotal } from './bill-draft.ts';
import { BillLinesComponent } from './bill-lines.component.ts';
import { DraftForm } from './draft-form.ts';
import { mayApproveInvoices, mayDraftInvoices } from './draft-view.ts';
import { InvoiceFormStore } from './invoice-form-state.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-invoice-form',
  imports: [FinalYearComponent, BillLinesComponent, NoticeComponent, PageComponent, RouterLink],
  host: { '(window:beforeunload)': 'form.unload($event)' },
  template: `
    @let now = store.opened();
    @let text = store.text();
    @let saving = store.saving();
    <app-page [heading]="id ? 'Change a draft invoice' : 'New invoice'">
      <a back routerLink="/sales/invoices" [queryParams]="{ show: 'drafts' }"><span aria-hidden="true">‹</span> Drafts</a>
      <p say class="muted">Saved as a draft. Nothing is in the books. It cannot be printed here yet.</p>
      @if (!mayWrite()) {
        <app-notice wrong>You are not allowed to write invoices.</app-notice>
      } @else if (now.kind === 'loading') {
        <p class="muted" role="status">Loading…</p>
      } @else if (now.kind === 'closed') {
        <app-notice>{{ now.words }} <a routerLink="/sales/invoices" [queryParams]="{ show: 'drafts' }">Drafts</a></app-notice>
      } @else if (now.kind === 'failed') {
        <app-notice wrong>{{ now.words }}</app-notice>
        <button type="button" (click)="load()">Try again</button>
      } @else {
        <form aria-label="Invoice" novalidate (submit)="$event.preventDefault(); save()">
          <fieldset class="bare" [disabled]="saving.kind === 'sending'">
            <div class="fields">
              <label class="wide">Customer <input #customer name="customer" maxlength="200" autocomplete="off" list="customers" [value]="text.customer" (input)="store.customer(customer.value)" /></label>
              <datalist id="customers">
                @for (name of store.customers(); track $index) {
                  <option [value]="name"></option>
                }
              </datalist>
              <label>Invoice date <input #date name="date" type="date" [value]="text.date" (change)="store.date(date.value)" /></label>
              <label>Due date <input #due name="dueDate" type="date" [value]="text.dueDate" (change)="store.change({ dueDate: due.value })" /></label>
              <label>Reference, printed on the invoice <input #reference name="reference" maxlength="100" autocomplete="off" [value]="text.reference" (input)="store.change({ reference: reference.value })" /></label>
              <label class="wide">Note, for you only <input #note name="note" maxlength="500" autocomplete="off" [value]="text.note" (input)="store.change({ note: note.value })" /></label>
            </div>
            <app-final-year [date]="text.date" />
            <p class="muted">Write amounts in {{ home() }}{{ now.choices.registered ? ', with GST' : '' }}.</p>
            <app-bill-lines [lines]="text.lines" [choices]="now.choices" selling (changed)="store.line($event.key, $event.change)" (added)="form.addLine()" (removed)="form.removeLine($event)" />
            <p class="total">Total {{ home() }} <strong>{{ total() }}</strong></p>
          </fieldset>
          @if (saving.kind === 'writing' && saving.problem) {
            <app-notice wrong>{{ saving.problem }}</app-notice>
          }
          @if (saving.kind === 'writing' && saving.saved) {
            <p><a [routerLink]="['/sales/invoices/drafts', saving.saved]">Open what was saved</a></p>
          }
          <div class="bar">
            <button class="go" type="submit" [disabled]="saving.kind === 'sending'">{{ id ? 'Save changes' : 'Save draft' }}</button>
            <a routerLink="/sales/invoices" [queryParams]="{ show: 'drafts' }">Cancel</a>
            @if (id && mayApprove()) {
              <a [routerLink]="['/sales/invoices/drafts', id, 'approve']">Approve…</a>
            }
          </div>
        </form>
        @if (id) {
          <div class="asking">
            @if (asking()) {
              <p>Discard this draft? It cannot be brought back.</p>
              <div class="bar">
                <button type="button" [disabled]="saving.kind === 'sending'" (click)="discard()">Discard it</button>
                <button type="button" class="quiet" data-keep [disabled]="saving.kind === 'sending'" (click)="ask(false)">Keep it</button>
              </div>
            } @else {
              <div class="bar"><button type="button" class="quiet" data-ask (click)="ask(true)">Discard draft</button></div>
            }
          </div>
        }
      }
    </app-page>
  `,
  styleUrl: './bill-form.css',
  styles: `
    .asking {
      margin-top: var(--s4);
    }
  `,
})
export class InvoiceFormComponent implements OnInit {
  protected readonly form = new DraftForm(() => this.store);
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id');
  protected readonly store = this.id ? new InvoiceFormStore(inject(API), this.id, true) : new InvoiceFormStore(inject(API));
  protected readonly asking = signal(false);

  protected readonly mayWrite = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayDraftInvoices(now.session.permissions);
  });

  protected readonly mayApprove = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayApproveInvoices(now.session.permissions);
  });

  protected readonly home = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.currency : '';
  });

  protected readonly total = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? typedTotal(this.store.text().lines, now.session.decimals) : '';
  });

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    const now = this.#session.state();
    if (now.kind !== 'signed-in') return;
    const { currency, decimals, timeZone } = now.session;
    await this.store.load({ currency, decimals, today: today(timeZone) });
  }

  mayLeave(): boolean {
    return this.form.mayLeave();
  }

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    this.form.focus(asking ? '[data-keep]' : '[data-ask]');
  }

  protected async save(): Promise<void> {
    if (await this.store.save()) await this.#toDrafts();
  }

  protected async discard(): Promise<void> {
    if (await this.store.discard()) await this.#toDrafts();
  }

  #toDrafts(): Promise<boolean> {
    return this.#router.navigate(['/sales/invoices'], { queryParams: { show: 'drafts' } });
  }
}
