import { Component, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { StarterAdded, StarterKind } from '../../../../../libs/api/src/routes.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { failure, starterChart } from './books-api.ts';
import { starterProblem } from './chart-texts.ts';

@Component({
  selector: 'app-starter-chart',
  imports: [NoticeComponent, RouterLink],
  template: `
    @if (done(); as words) {
      <app-notice>{{ words }} Next, <a routerLink="/bank/accounts">add your bank account</a>.</app-notice>
    } @else if (empty()) {
      <section aria-labelledby="starter">
        <h2 id="starter">Start with a ready-made chart</h2>
        <p class="muted">For a small business in New Zealand. See the list first. You can rename accounts and add your own afterwards.</p>
        <p class="kinds">
          @for (each of kinds; track each.kind) {
            <button type="button" [attr.aria-pressed]="shown()?.kind === each.kind" [disabled]="busy()" (click)="show(each.kind)">{{ each.label }}</button>
          }
        </p>
        @if (problem(); as words) {
          <app-notice wrong>{{ words }}</app-notice>
        }
        @if (shown(); as list) {
          <button type="button" class="go" [disabled]="busy()" (click)="add(list.kind)">Add these {{ list.accounts.length }} accounts</button>
          <table class="rows">
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
              </tr>
            </thead>
            <tbody>
              @for (account of list.accounts; track account.code) {
                <tr>
                  <td class="day">{{ account.code }}</td>
                  <td class="details">{{ account.name }}</td>
                  <td class="type">{{ account.type }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
      </section>
    }
  `,
  styles: `
    section {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    table {
      align-self: stretch;
    }
    .type {
      text-transform: capitalize;
    }
    .kinds {
      display: flex;
      gap: var(--s3);
    }
    [aria-pressed='true'] {
      font-weight: 600;
    }
  `,
})
export class StarterChartComponent {
  readonly empty = input.required<boolean>();
  readonly added = output();
  readonly #api = inject(API);
  protected readonly kinds: readonly { kind: StarterKind; label: string }[] = [
    { kind: 'sole', label: 'Self-employed' },
    { kind: 'company', label: 'Company' },
  ];
  protected readonly shown = signal<(StarterAdded & { kind: StarterKind }) | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly done = signal('');

  protected async show(kind: StarterKind): Promise<void> {
    await this.#ask(async () => this.shown.set({ ...(await starterChart(this.#api, kind, true)), kind }));
  }

  protected async add(kind: StarterKind): Promise<void> {
    await this.#ask(async () => {
      const { accounts } = await starterChart(this.#api, kind, false).catch((error: unknown) => {
        if (failure(error).details.some(({ code }) => code === 'chart_exists')) this.added.emit();
        throw error;
      });
      this.done.set(`Added ${accounts.length} accounts.`);
      this.added.emit();
    });
  }

  async #ask(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.problem.set('');
    try {
      await work();
    } catch (error) {
      this.problem.set(starterProblem(failure(error)));
    } finally {
      this.busy.set(false);
    }
  }
}
