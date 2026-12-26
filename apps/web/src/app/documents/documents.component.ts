import { afterNextRender, Component, computed, ElementRef, inject, Injector } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import type { Kind } from './documents-api.ts';
import { DocumentsStore } from './documents-state.ts';
import { documentLine, documentsProblem, pageWords, type Books } from './documents-view.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-documents',
  imports: [NoticeComponent, PageComponent, RouterLink],
  template: `
    @let now = store.list();
    <app-page [heading]="words.heading">
      <p say class="muted">{{ words.lead }}</p>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading {{ words.many }}…</p>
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
          @if (now.documents.length) {
            <table class="rows">
              <thead>
                <tr>
                  <th scope="col">{{ words.one }}</th>
                  <th scope="col" class="amount">Total</th>
                  <th scope="col" class="amount">Owing</th>
                </tr>
              </thead>
              <tbody>
                @for (line of lines(); track line.id) {
                  <tr class="line" (click)="open($event, line.id)">
                    <td class="details">
                      <a class="name" [attr.data-document]="line.id" [routerLink]="[line.id]">{{ line.name }}</a>
                      <span class="muted">{{ line.dated }}</span>
                      <span [class]="line.late ? 'wrong' : 'muted'">{{ line.due }}</span>
                      @if (line.notBooked) {
                        <span class="wrong">{{ line.notBooked }}</span>
                      }
                    </td>
                    <td class="amount">{{ line.total }}</td>
                    <td class="amount">
                      {{ line.owing }}
                      @if (line.overpaid) {
                        <span class="muted">Paid over</span>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          } @else if (now.next === null) {
            <p>No open {{ words.many }}.</p>
          } @else {
            <p>No open {{ words.many }} found yet. Show more looks further back.</p>
          }
          @if (now.next !== null) {
            @if (now.more !== 'idle' && now.more !== 'reading') {
              <app-notice wrong>{{ problem(now.more) }}</app-notice>
            }
            <p><button type="button" [disabled]="now.more === 'reading'" (click)="more()">Show more</button></p>
          }
        }
      }
    </app-page>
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
    .details > span,
    .amount span {
      display: block;
      font-weight: 400;
    }
    .wrong {
      color: var(--late);
    }
  `,
})
export class DocumentsComponent {
  readonly #route = inject(ActivatedRoute);
  readonly #router = inject(Router);
  readonly #kind = this.#route.snapshot.data['kind'] as Kind;
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new DocumentsStore(inject(API), this.#kind);
  protected readonly words = pageWords[this.#kind];
  protected readonly problem = documentsProblem;

  readonly #books = computed<Books>(() => {
    const now = this.#session.state();
    const { currency, timeZone } = now.kind === 'signed-in' ? now.session : { currency: '', timeZone: 'UTC' };
    return { currency, today: today(timeZone) };
  });

  protected readonly lines = computed(() => {
    const now = this.store.list();
    return now.kind === 'ready' ? now.documents.map((row) => documentLine(row, this.#kind, this.#books())) : [];
  });

  constructor() {
    void this.store.load();
  }

  protected open(event: Event, id: string): void {
    if ((event.target as Element).closest('a')) return;
    void this.#router.navigate([id], { relativeTo: this.#route });
  }

  protected async more(): Promise<void> {
    const shown = this.lines().length;
    await this.store.more();
    const next = this.lines()[shown];
    if (next) afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(`[data-document="${CSS.escape(next.id)}"]`)?.focus(), { injector: this.#injector });
  }
}
