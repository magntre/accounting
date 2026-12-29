import { afterNextRender, Component, computed, ElementRef, inject, Injector, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import type { OpeningItemRemoved } from '../../../../../libs/api/src/routes.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { API, SESSION } from '../services.ts';
import type { ItemChoice } from './unpaid-file.ts';
import { UnpaidColumnsComponent } from './unpaid-columns.component.ts';
import { UnpaidListStore } from './unpaid-list-state.ts';
import { UnpaidListComponent } from './unpaid-list.component.ts';
import { UnpaidSidesComponent } from './unpaid-sides.component.ts';
import { UnpaidStore } from './unpaid-state.ts';
import { UnpaidTheirs } from './unpaid-theirs.ts';
import { inTheirFile } from './chart-file.ts';
import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import { UnpaidTypedComponent } from './unpaid-typed.component.ts';
import { typedProblem, typedProblems } from './unpaid-typed.ts';
import { documents, found, problem, rowProblem } from './unpaid-texts.ts';

@Component({
  selector: 'app-unpaid',
  imports: [ChartLinkComponent, NoticeComponent, PageComponent, RouterLink, UnpaidColumnsComponent, UnpaidListComponent, UnpaidSidesComponent, UnpaidTypedComponent],
  template: `
    @let step = store.step();
    @let busy = step.kind === 'checking' || step.kind === 'saving';
    <app-page heading="Unpaid invoices and bills">
      <p>
        Enter the invoices you have sent and the bills you have received by the opening day that were not paid yet. A billing system that sends
        only paid invoices will not bring them by itself. Where your billing system will report its payment, use the billing system's number.
      </p>
      <p class="muted">The opening balances already hold these amounts, so nothing is posted to the ledger.</p>
      @if (typing()) {
        <app-unpaid-typed [home]="home()" [decimals]="decimals()" [busy]="busy" (edited)="edited()" (checking)="checkTyped($event)" (closed)="closeTyped()" />
      } @else {
        <form (submit)="check($event, chosen)">
          <label>
            Invoices and bills file (CSV)
            <input #chosen type="file" accept=".csv,text/csv" [disabled]="busy" (change)="choose(chosen)" />
          </label>
          <p class="muted">Your old system’s list of what is unpaid, one kind at a time, or a file with our headings. Checking changes nothing.</p>
          @if (theirs.rows(); as rows) {
            @if (theirs.offered(); as offered) {
              @if (offered.kind === 'ready') {
                <app-unpaid-columns [rows]="rows" [choice]="theirs.used()!" [offered]="offered.choices" [money]="money()" (choiceChange)="change($event)" />
              } @else if (offered.kind === 'failed') {
                <button type="button" (click)="theirs.load()">Try again</button>
              }
            }
          }
          @if (!theirs.rows()) {
            <p class="muted">
              With our headings: one row for each line of an invoice or bill. The first row is <code>kind,number,party,date,account,code,gross,tax,supply_info</code>.
              <a download="unpaid.csv" href="data:text/csv,kind,number,party,date,account,code,gross,tax,supply_info%0A">Download it as a template</a>.
            </p>
            <p class="muted">
              For due dates, US dollars or euros, the first row goes on with <code>due_date,currency,home_value</code>. The home value is what the
              amount was worth in your books' currency in your old books.
              <a
                download="unpaid-usd.csv"
                href="data:text/csv,kind,number,party,date,account,code,gross,tax,supply_info,due_date,currency,home_value%0Ainvoice,INV-8,Example%20Customer,2026-03-12,200,zero_sale,1000.00,,,2026-04-12,USD,1650.00%0A"
                >Download a template with one US dollar invoice as an example</a
              >; replace its row with yours.
            </p>
          }
          @if (missing(); as what) {
            <app-notice wrong>{{ what }}</app-notice>
          }
          @if (noFile()) {
            <app-notice wrong>Choose a file first.</app-notice>
          }
          <button type="submit" [disabled]="busy || theirs.reading() || !!missing()">Check file</button>
        </form>
        <button type="button" class="quiet" data-type (click)="type()">Type one by hand</button>
      }
      <div #outcome class="outcome" tabindex="-1">
        @switch (step.kind) {
          @case ('checking') {
            <p class="muted" role="status">{{ typed() ? 'Checking it…' : 'Checking the file…' }}</p>
          }
          @case ('checked') {
            <app-notice>{{ found(step.result) }} Nothing is saved yet.</app-notice>
            <app-unpaid-sides [sides]="step.result.sides" [decimals]="decimals()" [caption]="(typed() ? 'This one' : 'This file') + ' and what is saved already, beside the opening balances'" [heading]="typed() ? 'With this one' : 'With this file'" [savable]="step.result.added > 0" />
            @if (step.result.gstDiffers) {
              <p>The GST on these differs from what the opening balances hold for unpaid GST. After saving, Opening balances offers to move it.</p>
            }
            @if (step.result.added) {
              <button class="go" type="button" (click)="save()">Save {{ documents(step.result.added) }}</button>
            }
          }
          @case ('saving') {
            <p class="muted" role="status">Saving…</p>
          }
          @case ('saved') {
            <app-notice>Saved {{ documents(step.result.added) }}. Nothing was posted to the ledger.</app-notice>
            @if (step.result.gstToMove) {
              <p><a routerLink="/settings/opening">Next: GST on unpaid invoices and bills, on Opening balances</a></p>
            }
          }
          @case ('failed') {
            <app-notice wrong>
              {{ typed() ? typedProblem(step.step, step.error) : problem(step.step, step.error) }}
              @if (step.error.requestId && !(typed() && step.error.details.length)) {
                Reference: {{ step.error.requestId }}
              }
            </app-notice>
            <ul>
              @if (typed()) {
                @for (words of typedProblems(step.error.details, lineNumbers(), typedDate()); track words) {
                  <li>{{ words }} <app-chart-link [said]="words" /></li>
                }
                @for (detail of step.error.details; track $index) {
                  @if (detail.code === 'item_exists' && listed(detail.value)) {
                    <li><button type="button" class="quiet" (click)="saved().show(detail.value!)">Show the saved one</button></li>
                  }
                }
              } @else {
              @for (detail of step.error.details.slice(0, 20); track $index) {
                <li>
                  {{ rowProblem(placed(detail)) }} <app-chart-link [said]="rowProblem(detail)" />
                  @if (detail.code === 'item_exists' && listed(detail.value)) {
                    <button type="button" class="quiet" (click)="saved().show(detail.value!)">Show the saved one</button>
                  }
                </li>
              }
              }
            </ul>
            @if (!typed() && step.error.details.length > 20) {
              <p>And {{ step.error.details.length - 20 }} more.</p>
            }
          }
        }
      </div>
      <app-unpaid-list [store]="list" (changed)="store.forget()" (again)="enterAgain($event)" />
    </app-page>
  `,
  styles: `
    form,
    .outcome {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    ul {
      margin: 0;
    }
    ul:empty {
      display: none;
    }
    code {
      overflow-wrap: anywhere;
    }
  `,
})
export class UnpaidComponent {
  protected readonly store = new UnpaidStore(inject(API));
  protected readonly noFile = signal(false);
  protected readonly documents = documents;
  protected readonly found = found;
  protected readonly problem = problem;
  protected readonly rowProblem = rowProblem;
  protected readonly list = new UnpaidListStore(inject(API));
  protected readonly saved = viewChild.required(UnpaidListComponent);
  protected readonly theirs = new UnpaidTheirs(inject(API));
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly decimals = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.decimals : 0;
  });
  protected readonly home = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.currency : '';
  });
  protected readonly money = computed(() => ({ currency: this.home(), decimals: this.decimals() }));
  protected readonly missing = computed(() => this.theirs.missing(this.money()));
  #sent: readonly { readonly row: number }[] | null = null;
  protected readonly typing = signal(false);
  protected readonly typed = signal(false);
  protected readonly typedProblem = typedProblem;
  protected readonly typedProblems = typedProblems;
  private readonly form = viewChild(UnpaidTypedComponent);
  private readonly outcome = viewChild.required<ElementRef<HTMLElement>>('outcome');
  readonly #injector = inject(Injector);

  constructor() {
    void this.list.load();
  }

  protected listed(id: string | undefined): boolean {
    const state = this.list.state();
    return state.kind === 'ready' && state.list.items.some((item) => item.id === id);
  }

  protected async check(event: Event, chosen: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const file = chosen.files?.[0];
    this.noFile.set(!file);
    if (!file) return chosen.focus();
    if (this.theirs.reading() || this.missing()) return;
    this.typed.set(false);
    const read = this.theirs.file(this.money());
    this.#sent = read?.rows ?? null;
    await this.store.check(read?.file ?? file);
    this.#showOutcome();
  }

  protected choose(chosen: HTMLInputElement): void {
    this.noFile.set(false);
    this.edited();
    void this.theirs.choose(chosen.files?.[0]);
  }

  protected change(choice: ItemChoice): void {
    this.theirs.change(choice);
    this.edited();
  }

  protected placed(detail: ErrorDetail): ErrorDetail {
    return this.#sent ? inTheirFile(detail, this.#sent) : detail;
  }

  protected async checkTyped(file: Blob): Promise<void> {
    this.typed.set(true);
    this.#sent = null;
    await this.store.check(file);
    this.#showOutcome();
  }

  protected edited(): void {
    this.store.forget();
  }

  protected lineNumbers(): readonly number[] {
    return this.form()?.lineNumbers() ?? [];
  }

  protected typedDate(): string {
    return this.form()?.date() ?? '';
  }

  protected type(): void {
    this.store.forget();
    void this.theirs.choose(undefined);
    this.typing.set(true);
  }

  protected enterAgain(removed: OpeningItemRemoved): void {
    if (this.form() && !this.mayLeave()) return;
    this.type();
    afterNextRender(() => this.form()?.fill(removed), { injector: this.#injector });
  }

  protected closeTyped(): void {
    this.typing.set(false);
    this.store.forget();
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('[data-type]')?.focus(), { injector: this.#injector });
  }

  mayLeave(): boolean {
    return this.form()?.mayLeave() ?? true;
  }

  protected async save(): Promise<void> {
    await this.store.save();
    if (this.typed() && this.store.step().kind === 'saved') this.form()?.clear();
    this.#showOutcome();
    await this.list.load();
  }

  #showOutcome(): void {
    afterNextRender(() => this.outcome().nativeElement.focus(), { injector: this.#injector });
  }
}
