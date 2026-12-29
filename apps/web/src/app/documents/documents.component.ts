import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, type OnChanges } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { documentShows, openOnes, type Kind } from './documents-api.ts';
import { mayDiscard, mayDraftInvoices } from './draft-view.ts';
import { DraftsComponent } from './drafts.component.ts';
import { RepeatsComponent } from './repeats.component.ts';
import { DocumentsStore } from './documents-state.ts';
import { askedFor, documentLine, documentsProblem, emptyList, pageWords, showWords, type Books } from './documents-view.ts';
import { ANNOUNCER, found } from '../../../../../libs/web/src/announcer.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

const otherLeads = {
  invoiceDrafts: 'Invoices not yet approved. They are not in the books.',
  drafts: 'Bills not yet approved. They are not in the books.',
  repeats: 'Each makes a draft bill once its date has come. Nothing is booked until you approve the draft.',
};

@Component({
  selector: 'app-documents',
  imports: [DraftsComponent, NoticeComponent, PageComponent, RepeatsComponent, RouterLink, SayDirective],
  template: `
    @let now = store.list();
    <app-page [heading]="words.heading">
      <p say class="muted">{{ other ? otherLeads[other === 'drafts' && section === 'sales' ? 'invoiceDrafts' : other] : words.leads[asked.show] }}</p>
      <div bar class="bar">
        <nav class="shows" [attr.data-section]="section" [attr.aria-label]="'Which ' + words.many">
          @for (choice of shows; track choice) {
            <a routerLink="." [queryParams]="{ show: choice === 'open' ? null : choice }" queryParamsHandling="merge" [attr.aria-current]="!other && choice === asked.show ? 'true' : null">{{ showWords[choice] }}</a>
          }
          <a routerLink="." [queryParams]="{ show: 'drafts' }" [attr.aria-current]="other === 'drafts' ? 'true' : null">Drafts</a>
          @if (section === 'purchases') {
            <a routerLink="." [queryParams]="{ show: 'repeats' }" [attr.aria-current]="other === 'repeats' ? 'true' : null">Repeating</a>
          }
        </nav>
        @if (section === 'sales' && mayWriteInvoices()) {
          <a class="go" routerLink="/sales/invoices/new">New invoice</a>
        }
        @if (section === 'purchases' && other !== 'repeats' && mayEnter()) {
          <a class="go" routerLink="/purchases/bills/new">New bill</a>
          <a class="add-files" routerLink="/purchases/bills/add">Add receipts or bills</a>
        }
        @if (!other) {
          <form class="search" role="search" (submit)="find($event, box.value)">
            <label>
              Number or {{ words.party.toLowerCase() }}
              <input #box type="search" maxlength="100" autocomplete="off" [value]="asked.search" />
            </label>
            <button type="submit">Search</button>
          </form>
        }
      </div>
      @if (other === 'drafts') {
        <app-drafts />
      } @else if (other === 'repeats') {
        <app-repeats />
      } @else {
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
                    <th scope="col" class="wide">Number</th>
                    <th scope="col">
                      <span class="wide-words">{{ words.party }}</span>
                      <span class="narrow-only">{{ words.one }}</span>
                    </th>
                    <th scope="col" class="wide">Date</th>
                    <th scope="col" class="wide">Due</th>
                    <th scope="col" class="amount">Total</th>
                    <th scope="col" class="amount">Owing</th>
                  </tr>
                </thead>
                <tbody>
                  @for (line of lines(); track line.id) {
                    <tr class="line" (click)="open($event, line.id)">
                      <td class="wide nowrap">{{ line.number }}</td>
                      <td class="details">
                        <a class="name" [attr.data-document]="line.id" [routerLink]="[line.id]" queryParamsHandling="preserve">{{ line.name }}</a>
                        <span class="muted narrow-only">{{ line.dated }}</span>
                        <span class="narrow-only" [class]="line.late ? 'wrong' : 'muted'">{{ line.due }}</span>
                        @if (line.notBooked) {
                          <span class="wrong">{{ line.notBooked }}</span>
                        }
                      </td>
                      <td class="wide nowrap">{{ line.day }}</td>
                      <td class="wide nowrap due">
                        {{ line.dueDay }}
                        @if (line.overdue) {
                          <span class="wrong">{{ line.overdue }}</span>
                        }
                      </td>
                      <td class="amount">{{ line.total }}</td>
                      <td class="amount">
                        {{ line.owing }}
                        @if (line.over) {
                          <span class="muted">{{ line.over }}</span>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p appSay>{{ empty(now.next !== null) }}</p>
            }
            @if (now.next !== null) {
              @if (now.more !== 'idle' && now.more !== 'reading') {
                <app-notice wrong>{{ problem(now.more) }}</app-notice>
              }
              <p><button type="button" [disabled]="now.more === 'reading'" (click)="more()">Show more</button></p>
            }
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
    .due span,
    .amount span {
      display: block;
      font-weight: 400;
    }
    .wrong {
      color: var(--late);
    }
    .shows,
    .search {
      display: flex;
      flex-wrap: wrap;
      align-items: end;
      gap: var(--s3);
    }
    .shows a {
      display: flex;
      align-items: center;
      min-height: var(--control);
      border-bottom: var(--mark) solid transparent;
      color: var(--ink-2);
      text-decoration: none;
    }
    .shows a:hover {
      border-bottom-color: var(--rim);
      color: var(--ink);
    }
    .shows a[aria-current] {
      border-bottom-color: var(--section);
      color: var(--ink);
      font-weight: var(--strong);
    }
    .bar {
      column-gap: var(--s6);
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
      .wide,
      .wide-words {
        display: none !important;
      }
      .search,
      .search label {
        flex: 1 1 100%;
      }
      .search label {
        flex: 1 1 10rem;
      }
    }
  `,
})
export class DocumentsComponent implements OnChanges {
  readonly show = input<string>();
  readonly search = input<string>();
  protected asked = openOnes;
  protected other: 'drafts' | 'repeats' | null = null;
  protected readonly otherLeads = otherLeads;
  protected readonly shows = documentShows;
  protected readonly showWords = showWords;
  readonly #route = inject(ActivatedRoute);
  readonly #router = inject(Router);
  readonly #kind = this.#route.snapshot.data['kind'] as Kind;
  readonly #session = inject(SESSION);
  protected readonly mayEnter = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayDiscard(now.session.permissions);
  });
  protected readonly mayWriteInvoices = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayDraftInvoices(now.session.permissions);
  });
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #announcer = inject(ANNOUNCER);
  #shown = false;
  protected readonly store = new DocumentsStore(inject(API), this.#kind);
  protected readonly words = pageWords[this.#kind];
  protected readonly section = this.#kind;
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

  ngOnChanges(): void {
    const show = this.show();
    this.other = show === 'drafts' || (show === 'repeats' && this.#kind === 'purchases') ? show : null;
    this.asked = askedFor(this.show(), this.search());
    if (!this.other) void this.#load(this.#shown);
    this.#shown = true;
  }

  protected find(event: Event, typed: string): void {
    event.preventDefault();
    const search = typed.trim();
    if (search === this.asked.search) void this.#load(true);
    else void this.#router.navigate([], { relativeTo: this.#route, queryParams: { search: search || null }, queryParamsHandling: 'merge' });
  }

  async #load(say: boolean): Promise<void> {
    const asked = this.asked;
    await this.store.load(asked);
    const now = this.store.list();
    if (say && asked === this.asked && now.kind === 'ready' && now.documents.length) {
      this.#announcer.say(found(now.documents.length, now.next !== null, this.words.one.toLowerCase(), this.words.many));
    }
  }

  protected empty(more: boolean): string {
    return emptyList(this.#kind, this.asked, more);
  }

  protected open(event: Event, id: string): void {
    if ((event.target as Element).closest('a')) return;
    void this.#router.navigate([id], { relativeTo: this.#route, queryParamsHandling: 'preserve' });
  }

  protected async more(): Promise<void> {
    const shown = this.lines().length;
    await this.store.more();
    const next = this.lines()[shown];
    if (next) afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(`[data-document="${CSS.escape(next.id)}"]`)?.focus(), { injector: this.#injector });
  }
}
