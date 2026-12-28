import { afterNextRender, Component, ElementRef, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { moveInRows } from '../../../../../libs/web/src/row-in-hand.ts';
import { API } from '../services.ts';
import { ChartStore } from './chart-state.ts';
import { changes, importLabel, listCaption, problem, rowProblem, summary } from './chart-texts.ts';
import { ownAccounts } from './own-accounts.ts';
import { ChartRolesComponent } from './roles.component.ts';
import { journalSession } from '../journals/session.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-chart',
  imports: [ChartRolesComponent, NoticeComponent, PageComponent, RouterLink],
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
        @if (!now.accounts.length) {
          <p>No accounts yet. Import a chart to start.</p>
        }
        <details #panel [open]="opened() ?? !own(now.accounts).length" (toggle)="opened.set(panel.open)">
          <summary>Import a chart</summary>
          <form (submit)="check($event, chosen)">
            <label>
              Chart file (CSV)
              <input #chosen type="file" accept=".csv,text/csv" [disabled]="busy" (change)="store.forget()" />
            </label>
            <p class="muted">The first row is <code>code,name,type</code>. Checking changes nothing.</p>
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
          <app-chart-roles [accounts]="now.accounts" />
        }
        @if (now.accounts.length) {
          <table class="rows">
            <caption class="muted">{{ listCaption(now.accounts.length) }}</caption>
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
              </tr>
            </thead>
            <tbody (keydown)="move($event, held())" (focusin)="hold($event)">
              @for (account of now.accounts; track account.code; let index = $index) {
                <tr [tabindex]="index === held() ? 0 : -1">
                  <td class="day">{{ account.code }}</td>
                  <td class="details">{{ account.name }}</td>
                  <td class="type">{{ account.type }}</td>
                </tr>
              }
            </tbody>
          </table>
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
    summary {
      min-height: var(--control);
      cursor: pointer;
      color: var(--act);
    }
    ul {
      margin: 0;
    }
    .type {
      text-transform: capitalize;
    }
  `,
})
export class ChartComponent {
  protected readonly store = new ChartStore(inject(API));
  protected readonly session = journalSession();
  protected readonly held = signal(0);
  protected readonly opened = signal<boolean | undefined>(undefined);
  protected readonly move = moveInRows;
  protected readonly own = ownAccounts;
  protected readonly changes = changes;
  protected readonly listCaption = listCaption;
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
    if (!file) return chosen.focus();
    await this.store.check(file);
    this.#showOutcome();
  }

  protected async confirm(): Promise<void> {
    await this.store.confirm();
    this.held.set(0);
    this.#showOutcome();
  }

  protected hold(event: FocusEvent): void {
    const row = (event.target as HTMLElement).closest('tr');
    if (row) this.held.set(row.sectionRowIndex);
  }

  #showOutcome(): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.outcome')?.focus(), { injector: this.#injector });
  }
}
