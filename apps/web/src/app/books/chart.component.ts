import { afterNextRender, Component, computed, ElementRef, inject, Injector, signal } from '@angular/core';
import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import { RouterLink } from '@angular/router';
import { fileRows, type FileRow } from '../bank/file-columns.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { AddAccountComponent } from './add-account.component.ts';
import { largestFile } from './books-api.ts';
import { ChartAccountsComponent } from './chart-accounts.component.ts';
import { ChartColumnsComponent } from './chart-columns.component.ts';
import { firstChoice, inTheirFile, isOurFile, ourFile, tooLarge, readAccounts, unfinished, unread, type Choice, type ReadAccount } from './chart-file.ts';
import { ChartStore } from './chart-state.ts';
import { StarterChartComponent } from './starter-chart.component.ts';
import { changes, importLabel, problem, rowProblem, summary } from './chart-texts.ts';
import { ownAccounts } from './own-accounts.ts';
import { ChartRolesComponent } from './roles.component.ts';
import { journalSession } from '../journals/session.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-chart',
  imports: [AddAccountComponent, ChartAccountsComponent, ChartColumnsComponent, ChartRolesComponent, NoticeComponent, PageComponent, RouterLink, StarterChartComponent],
  template: `
    @let now = store.list();
    @let step = store.importing();
    @let busy = step.kind === 'checking' || step.kind === 'importing';
    <app-page heading="Chart of accounts">
      @if (now.kind === 'loading') {
        <p class="muted" role="status">Loading accounts…</p>
      } @else if (now.kind === 'failed') {
        <app-notice wrong>
          The accounts could not be loaded.
          @if (now.error.requestId) {
            Reference: {{ now.error.requestId }}
          }
        </app-notice>
        <p><button type="button" (click)="store.load()">Try again</button></p>
      } @else {
        @if (!own(now.accounts).length) {
          <p>
            No accounts yet.
            @if (session.may('accounts.import')) {
              Start with a ready-made chart, add an account, or import a chart.
            }
          </p>
        }
        @if (session.may('accounts.import')) {
          <app-starter-chart [empty]="!own(now.accounts).length" (added)="store.refresh()" />
          <app-add-account (added)="store.refresh()" />
        }
        <details #panel [open]="opened() ?? (!own(now.accounts).length && !session.may('accounts.import'))" (toggle)="opened.set(panel.open)">
          <summary>Import a chart</summary>
          <form (submit)="check($event, chosen)">
            <label>
              Chart file (CSV)
              <input #chosen type="file" accept=".csv,text/csv" [disabled]="busy" (change)="choose(chosen)" />
            </label>
            <p class="muted">Your old system’s chart, or a file with the headings <code>code,name,type</code>. Checking changes nothing.</p>
            @if (theirs(); as rows) {
              <app-chart-columns [rows]="rows" [choice]="choice()!" (choiceChange)="change($event)" />
            }
            @if (missing(); as what) {
              <app-notice wrong>{{ what }}</app-notice>
            }
            @if (noFile()) {
              <app-notice wrong>Choose a file first.</app-notice>
            }
            <button type="submit" [disabled]="busy || reading() || !!missing()">Check file</button>
          </form>
          <div class="outcome" tabindex="-1">
            @switch (step.kind) {
              @case ('checking') {
                <p class="muted" role="status">Checking the file…</p>
              }
              @case ('checked') {
                @if (changes(step.result)) {
                  <app-notice>{{ summary(step.result) }} Nothing is imported yet.</app-notice>
                  <button class="go" type="button" (click)="confirm()">{{ importLabel(step.result) }}</button>
                } @else {
                  <app-notice>Nothing would change: the books already hold every account in the file.</app-notice>
                }
              }
              @case ('importing') {
                <p class="muted" role="status">Importing…</p>
              }
              @case ('imported') {
                <app-notice>Imported. {{ summary(step.result) }}</app-notice>
              }
              @case ('failed') {
                <app-notice wrong>
                  {{ problem(step.step, step.error) }}
                  @if (step.error.requestId) {
                    Reference: {{ step.error.requestId }}
                  }
                </app-notice>
                @if (step.error.details.length) {
                  <ul>
                    @for (detail of step.error.details.slice(0, 20); track $index) {
                      <li>{{ reason(detail) }}</li>
                    }
                  </ul>
                  @if (step.error.details.length > 20) {
                    <p>And {{ step.error.details.length - 20 }} more.</p>
                  }
                }
              }
            }
          </div>
        </details>
        @if (now.accounts.length && session.may('reports.lines.read')) {
          <p><a routerLink="/settings/report-lines">Choose the report line of each account</a></p>
        }
        @if (now.accounts.length && session.may('accounts.roles.update')) {
          <app-chart-roles [accounts]="now.accounts" (added)="store.refresh()" />
        }
        @if (now.accounts.length) {
          <app-chart-accounts [store]="store" [accounts]="now.accounts" />
        }
      }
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
    .outcome:not(:empty) {
      margin-top: var(--s3);
    }
    summary {
      min-height: var(--control);
      cursor: pointer;
      color: var(--act);
    }
    ul {
      margin: 0;
    }
  `,
})
export class ChartComponent {
  protected readonly store = new ChartStore(inject(API));
  protected readonly noFile = signal(false);
  protected readonly session = journalSession();
  protected readonly opened = signal<boolean | undefined>(undefined);
  protected readonly own = ownAccounts;
  protected readonly changes = changes;
  protected readonly summary = summary;
  protected readonly importLabel = importLabel;
  protected readonly problem = problem;
  protected readonly theirs = signal<readonly FileRow[] | null>(null);
  protected readonly choice = signal<Choice | undefined>(undefined);
  protected readonly reading = signal(false);
  protected readonly refused = signal<string | null>(null);
  protected readonly missing = computed(() => {
    const rows = this.theirs();
    return rows ? unfinished(rows, this.choice()!) : this.refused();
  });
  #sent: readonly ReadAccount[] | null = null;
  #picked = 0;
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  constructor() {
    void this.store.load();
  }

  protected async check(event: Event, chosen: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const file = chosen.files?.[0];
    this.noFile.set(!file);
    if (!file) return chosen.focus();
    if (this.reading() || this.missing()) return;
    const rows = this.theirs();
    this.#sent = rows ? readAccounts(rows, this.choice()!).accounts : null;
    await this.store.check(this.#sent ? ourFile(this.#sent) : file);
    this.#showOutcome();
  }

  protected async choose(chosen: HTMLInputElement): Promise<void> {
    const picked = ++this.#picked;
    this.noFile.set(false);
    this.store.forget();
    this.theirs.set(null);
    this.refused.set(null);
    const file = chosen.files?.[0];
    this.reading.set(false);
    if (!file) return;
    if (file.size > largestFile) return this.refused.set(tooLarge);
    this.reading.set(true);
    const bytes = await file.arrayBuffer().catch(() => null);
    if (picked !== this.#picked) return;
    this.reading.set(false);
    const rows = bytes && fileRows(new Uint8Array(bytes));
    this.refused.set(unread(rows));
    if (this.refused() || !rows || isOurFile(rows)) return;
    this.choice.set(firstChoice(rows, this.choice()));
    this.theirs.set(rows);
  }

  protected change(choice: Choice): void {
    this.choice.set(choice);
    this.store.forget();
  }

  protected reason(detail: ErrorDetail): string {
    return rowProblem(this.#sent ? inTheirFile(detail, this.#sent) : detail);
  }

  protected async confirm(): Promise<void> {
    await this.store.confirm();
    this.#showOutcome();
  }

  #showOutcome(): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.outcome')?.focus(), { injector: this.#injector });
  }
}
