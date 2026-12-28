import { afterNextRender, Component, computed, ElementRef, inject, Injector, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { API, SESSION } from '../services.ts';
import { UnpaidStore } from './unpaid-state.ts';
import { documents, found, problem, rowProblem, sideRows } from './unpaid-texts.ts';

@Component({
  selector: 'app-unpaid',
  imports: [ChartLinkComponent, NoticeComponent, PageComponent, RouterLink],
  template: `
    @let step = store.step();
    @let busy = step.kind === 'checking' || step.kind === 'saving';
    <app-page heading="Unpaid invoices and bills">
      <p>
        Enter the invoices you have sent and the bills you have received by the opening day that were not paid yet. A billing system that sends
        only paid invoices will not bring them by itself.
      </p>
      <p class="muted">The opening balances already hold these amounts, so nothing is posted to the ledger.</p>
      <form (submit)="check($event, chosen)">
        <label>
          Invoices and bills file (CSV)
          <input #chosen type="file" accept=".csv,text/csv" [disabled]="busy" (change)="store.forget()" />
        </label>
        <p class="muted">
          One row for each line of an invoice or bill. The first row is <code>kind,number,party,date,account,code,gross,tax,supply_info</code>.
          <a download="unpaid.csv" href="data:text/csv,kind,number,party,date,account,code,gross,tax,supply_info%0A">Download it as a template</a>.
          Checking changes nothing.
        </p>
        <p class="muted">
          For due dates, US dollars or euros, the first row goes on with <code>due_date,currency,home_value</code>. The home value is what the
          amount was worth in New Zealand dollars in your old books.
          <a
            download="unpaid-usd.csv"
            href="data:text/csv,kind,number,party,date,account,code,gross,tax,supply_info,due_date,currency,home_value%0Ainvoice,INV-8,Example%20Customer,2026-03-12,200,zero_sale,1000.00,,,2026-04-12,USD,1650.00%0A"
            >Download a template with one US dollar invoice as an example</a
          >; replace its row with yours.
        </p>
        <button type="submit" [disabled]="busy">Check file</button>
      </form>
      <div #outcome class="outcome" tabindex="-1">
        @switch (step.kind) {
          @case ('checking') {
            <p class="muted" role="status">Checking the file…</p>
          }
          @case ('checked') {
            <app-notice>{{ found(step.result) }} Nothing is saved yet.</app-notice>
            <table class="rows fit">
              <caption class="muted">This file and what is saved already, beside the opening balances</caption>
              <thead>
                <tr>
                  <th scope="col"></th>
                  <th scope="col" class="money">With this file</th>
                  <th scope="col" class="money">Opening balances</th>
                  <th scope="col" class="money">Difference</th>
                </tr>
              </thead>
              <tbody>
                @for (row of sideRows(step.result, decimals()); track row.name) {
                  <tr>
                    <th scope="row">{{ row.name }}</th>
                    <td class="money">{{ row.file }}</td>
                    <td class="money">{{ row.opening }}</td>
                    <td class="money">{{ row.difference }}</td>
                  </tr>
                }
              </tbody>
            </table>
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
              {{ problem(step.step, step.error) }}
              @if (step.error.requestId) {
                Reference: {{ step.error.requestId }}
              }
            </app-notice>
            <ul>
              @for (detail of step.error.details.slice(0, 20); track $index) {
                <li>{{ rowProblem(detail) }} <app-chart-link [said]="rowProblem(detail)" /></li>
              }
            </ul>
            @if (step.error.details.length > 20) {
              <p>And {{ step.error.details.length - 20 }} more.</p>
            }
          }
        }
      </div>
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
    .money {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    ul {
      margin: 0;
    }
    ul:empty {
      display: none;
    }
  `,
})
export class UnpaidComponent {
  protected readonly store = new UnpaidStore(inject(API));
  protected readonly documents = documents;
  protected readonly found = found;
  protected readonly problem = problem;
  protected readonly rowProblem = rowProblem;
  protected readonly sideRows = sideRows;
  readonly #session = inject(SESSION);
  protected readonly decimals = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.decimals : 0;
  });
  private readonly outcome = viewChild.required<ElementRef<HTMLElement>>('outcome');
  readonly #injector = inject(Injector);

  protected async check(event: Event, chosen: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const file = chosen.files?.[0];
    if (!file) return chosen.focus();
    await this.store.check(file);
    this.#showOutcome();
  }

  protected async save(): Promise<void> {
    await this.store.save();
    this.#showOutcome();
  }

  #showOutcome(): void {
    afterNextRender(() => this.outcome().nativeElement.focus(), { injector: this.#injector });
  }
}
