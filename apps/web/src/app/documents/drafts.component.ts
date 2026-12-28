import { afterNextRender, Component, computed, ElementRef, inject, Injector } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { draftRow, type DraftBooks } from './draft-view.ts';
import { DraftsStore } from './drafts-state.ts';
import { documentsProblem } from './documents-view.ts';

@Component({
  selector: 'app-drafts',
  imports: [NoticeComponent, RouterLink],
  template: `
    @let now = store.list();
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading drafts…</p>
      }
      @case ('failed') {
        <app-notice wrong>
          {{ problem(now.error) }}
          @if (now.error.requestId) {
            Reference: {{ now.error.requestId }}
          }
        </app-notice>
        <p><button type="button" (click)="store.load()">Try again</button></p>
      }
      @case ('ready') {
        @if (lines().length) {
          <table class="rows">
            <thead>
              <tr>
                <th scope="col">Supplier</th>
                <th scope="col" class="wide">Number</th>
                <th scope="col" class="wide">Date</th>
                <th scope="col" class="amount">Total</th>
              </tr>
            </thead>
            <tbody>
              @for (line of lines(); track line.id) {
                <tr class="line" (click)="open($event, line.id)">
                  <td class="details">
                    <a class="name" [attr.data-draft]="line.id" [routerLink]="['/purchases/bills/drafts', line.id]">{{ line.name }}</a>
                    <span class="muted narrow-only">{{ line.under }}</span>
                    @if (line.file !== null) {
                      <span class="muted">File: {{ line.file }}</span>
                    }
                  </td>
                  <td class="wide nowrap">{{ line.number }}</td>
                  <td class="wide nowrap">{{ line.day }}</td>
                  <td class="amount">{{ line.total }}</td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p role="status">No draft bills.</p>
        }
        @if (now.next !== null) {
          @if (now.more !== 'idle' && now.more !== 'reading') {
            <app-notice wrong>{{ problem(now.more) }}</app-notice>
          }
          <p><button type="button" [disabled]="now.more === 'reading'" (click)="more()">Show more</button></p>
        }
      }
    }
  `,
  styles: `
    p {
      margin: 0;
    }
    tr.line {
      cursor: pointer;
    }
    .name {
      color: inherit;
    }
    .details > span {
      display: block;
      overflow-wrap: anywhere;
      font-weight: 400;
    }
    .nowrap {
      white-space: nowrap;
    }
    @media screen and (min-width: 701px) {
      .narrow-only {
        display: none !important;
      }
    }
    @media screen and (max-width: 700px) {
      .wide {
        display: none !important;
      }
    }
  `,
})
export class DraftsComponent {
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new DraftsStore(inject(API));
  protected readonly problem = documentsProblem;

  protected readonly lines = computed(() => {
    const now = this.store.list();
    const session = this.#session.state();
    if (now.kind !== 'ready' || session.kind !== 'signed-in') return [];
    const { currency, decimals, timeZone } = session.session;
    const books: DraftBooks = { currency, decimals, today: today(timeZone) };
    return now.drafts.map((draft) => draftRow(draft, books));
  });

  constructor() {
    void this.store.load();
  }

  protected open(event: Event, id: string): void {
    if (!(event.target as Element).closest('a')) void this.#router.navigate(['/purchases/bills/drafts', id]);
  }

  protected async more(): Promise<void> {
    const shown = this.lines().length;
    await this.store.more();
    const next = this.lines()[shown];
    if (next) afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(`[data-draft="${CSS.escape(next.id)}"]`)?.focus(), { injector: this.#injector });
  }
}
