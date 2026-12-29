import { afterNextRender, Component, computed, ElementRef, inject, Injector } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { draftRow, type DraftBooks } from './draft-view.ts';
import { DraftsStore } from './drafts-state.ts';
import { documentsProblem } from './documents-view.ts';
import type { Kind } from './documents-api.ts';
import { draftPage } from './drafts-api.ts';
import { invoiceDraftPage } from './invoice-drafts-api.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';
import { ANNOUNCER, found } from '../../../../../libs/web/src/announcer.ts';

@Component({
  selector: 'app-drafts',
  imports: [NoticeComponent, RouterLink, SayDirective],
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
                <th scope="col">{{ sales ? 'Customer' : 'Supplier' }}</th>
                @if (!sales) {
                  <th scope="col" class="wide">Number</th>
                }
                <th scope="col" class="wide">Date</th>
                <th scope="col" class="amount">Total</th>
              </tr>
            </thead>
            <tbody>
              @for (line of lines(); track line.id) {
                <tr class="line" (click)="open($event, line.id)">
                  <td class="details">
                    <a class="name" [attr.data-draft]="line.id" [routerLink]="[at, line.id]">{{ line.name }}</a>
                    <span class="muted narrow-only">{{ line.under }}</span>
                    @if (line.file !== null) {
                      <span class="muted">File: {{ line.file }}</span>
                    }
                  </td>
                  @if (!sales) {
                    <td class="wide nowrap">{{ line.number }}</td>
                  }
                  <td class="wide nowrap">{{ line.day }}</td>
                  <td class="amount">{{ line.total }}</td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p appSay>No draft {{ sales ? 'invoices' : 'bills' }}.</p>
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
  readonly #announcer = inject(ANNOUNCER);
  protected readonly sales = (inject(ActivatedRoute).snapshot.data['kind'] as Kind) === 'sales';
  protected readonly at = this.sales ? '/sales/invoices/drafts' : '/purchases/bills/drafts';
  protected readonly store = new DraftsStore(inject(API), this.sales ? invoiceDraftPage : draftPage);
  protected readonly problem = documentsProblem;

  protected readonly lines = computed(() => {
    const now = this.store.list();
    const session = this.#session.state();
    if (now.kind !== 'ready' || session.kind !== 'signed-in') return [];
    const { currency, decimals, timeZone } = session.session;
    const books: DraftBooks = { currency, decimals, today: today(timeZone) };
    return now.drafts.map((draft) => {
      const row = draftRow(draft, books, this.sales ? 'No customer yet' : undefined);
      return this.sales ? { ...row, under: draft.date === null ? 'No date' : `Dated ${row.day}` } : row;
    });
  });

  constructor() {
    void this.#load();
  }

  async #load(): Promise<void> {
    await this.store.load();
    const now = this.store.list();
    if (now.kind === 'ready' && now.drafts.length) this.#announcer.say(found(now.drafts.length, now.next !== null, this.sales ? 'draft invoice' : 'draft bill', this.sales ? 'draft invoices' : 'draft bills'));
  }

  protected open(event: Event, id: string): void {
    if (!(event.target as Element).closest('a')) void this.#router.navigate([this.at, id]);
  }

  protected async more(): Promise<void> {
    const shown = this.lines().length;
    await this.store.more();
    const next = this.lines()[shown];
    if (next) afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(`[data-draft="${CSS.escape(next.id)}"]`)?.focus(), { injector: this.#injector });
  }
}
