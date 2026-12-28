import { afterNextRender, Component, ElementRef, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { AddAccountComponent } from './add-account.component.ts';
import { ChartAccountsComponent } from './chart-accounts.component.ts';
import { ChartStore } from './chart-state.ts';
import { StarterChartComponent } from './starter-chart.component.ts';
import { changes, importLabel, problem, rowProblem, summary } from './chart-texts.ts';
import { ownAccounts } from './own-accounts.ts';
import { ChartRolesComponent } from './roles.component.ts';
import { journalSession } from '../journals/session.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-chart',
  imports: [AddAccountComponent, ChartAccountsComponent, ChartRolesComponent, NoticeComponent, PageComponent, RouterLink, StarterChartComponent],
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
              <input #chosen type="file" accept=".csv,text/csv" [disabled]="busy" (change)="noFile.set(false); store.forget()" />
            </label>
            <p class="muted">The first row is <code>code,name,type</code>. Checking changes nothing.</p>
            @if (noFile()) {
              <app-notice wrong>Choose a file first.</app-notice>
            }
            <button type="submit" [disabled]="busy">Check file</button>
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
                      <li>{{ rowProblem(detail) }}</li>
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
  protected readonly rowProblem = rowProblem;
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
    await this.store.check(file);
    this.#showOutcome();
  }

  protected async confirm(): Promise<void> {
    await this.store.confirm();
    this.#showOutcome();
  }

  #showOutcome(): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.outcome')?.focus(), { injector: this.#injector });
  }
}
