import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { chart } from '../books/books-api.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { ApproveDraftComponent } from './approve.component.ts';
import { draftView, goneDraft, mayApprove, mayDiscard } from './draft-view.ts';
import { becameOfDraft, discardDraft, oneDraft } from './drafts-api.ts';
import { documentsProblem } from './documents-view.ts';
import { FilePanelComponent } from './file-panel.component.ts';
import { FilesLinkComponent } from './files-link.component.ts';
import { pageFiles } from './files-parts.ts';

@Component({
  selector: 'app-draft',
  imports: [ApproveDraftComponent, FilePanelComponent, FilesLinkComponent, NoticeComponent, PageComponent, RouterLink],
  template: `
    @let shown = view();
    <app-page [heading]="shown?.title ?? gone()?.title ?? 'Draft bill'">
      <a back routerLink="/purchases/bills" [queryParams]="{ show: 'drafts' }"><span aria-hidden="true">‹</span> Drafts</a>
      @if (!gone()) {
        <p say class="muted">Not in the books until it is approved.</p>
      }
      @if (draft.isLoading()) {
        <p class="muted" role="status">Loading…</p>
      } @else if (failure(); as error) {
        @if (error.status === 404) {
          @if (gone(); as ended) {
            <app-notice>
              {{ ended.said }}
              @if (ended.approved) {
                <a [routerLink]="['/purchases/bills', id()]">Open the bill</a>
              }
            </app-notice>
            <p><a routerLink="/purchases/bills" [queryParams]="{ show: 'all' }">All bills</a></p>
          } @else {
            <p class="muted" role="status">Loading…</p>
          }
        } @else {
          <app-notice wrong>
            {{ problem(error) }}
            @if (error.requestId) {
              Reference: {{ error.requestId }}
            }
          </app-notice>
          <button type="button" (click)="draft.reload()">Try again</button>
        }
      } @else if (shown) {
        @if (draft.value()?.repeated) {
          <p class="repeated">Made from a repeating bill. <a routerLink="/purchases/bills" [queryParams]="{ show: 'repeats' }">Repeating bills</a></p>
        }
        <div class="beside">
          <div>
          @if (mayDiscard()) {
            <p><a routerLink="change">Change it</a></p>
          }
          <section>
            <div class="titled">
              <h2 id="lines">Lines</h2>
              <app-files-link [files]="files" />
            </div>
            <p class="muted">Amounts include any GST.</p>
            @if (shown.lines.length) {
              <table class="rows" aria-labelledby="lines">
                <thead>
                  <tr>
                    <th scope="col">What was bought</th>
                    <th scope="col" class="amount">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  @for (line of shown.lines; track $index) {
                    <tr>
                      <td class="details">
                        {{ line.what }}
                        <span class="muted">{{ line.under }}</span>
                      </td>
                      <td class="amount">{{ line.amount }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="muted">No lines yet.</p>
            }
            <dl class="totals">
              <dt class="strong">{{ shown.totalName }}</dt>
              <dd class="strong">{{ shown.total }}</dd>
            </dl>
          </section>
          <section>
            <h2>About this draft</h2>
            <dl class="about">
              @for (fact of shown.about; track fact.label) {
                <dt class="muted">{{ fact.label }}</dt>
                <dd>{{ fact.value }}</dd>
              }
            </dl>
          </section>
          @if (mayApprove() && draft.value(); as loaded) {
            <app-approve-draft [draft]="loaded" [changeable]="mayDiscard()" [dated]="shown.dated" (stale)="draft.reload()" />
          }
          @if (mayDiscard()) {
            <section class="actions">
              @if (refused(); as error) {
                <app-notice wrong>{{ problem(error) }}</app-notice>
              }
              @if (asking()) {
                <p>Discard this draft? It cannot be brought back.</p>
                <div class="bar">
                  <button type="button" [disabled]="discarding()" (click)="discard()">Discard it</button>
                  <button type="button" class="quiet" data-keep [disabled]="discarding()" (click)="ask(false)">Keep it</button>
                </div>
              } @else {
                <button type="button" class="quiet" data-ask (click)="ask(true)">Discard draft</button>
              }
            </section>
          }
          </div>
          <app-file-panel [files]="files" />
        </div>
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0;
    }
    h2 {
      margin: 0 0 var(--s2);
    }
    .repeated {
      margin-bottom: var(--s4);
    }
    app-approve-draft,
    section + section {
      margin-top: var(--s4);
    }
    .actions {
      display: grid;
      gap: var(--s2);
      justify-items: start;
    }
    .details > span {
      display: block;
      font-weight: 400;
    }
    .totals {
      display: grid;
      gap: var(--s1) var(--s6);
      margin: var(--s2) 0 0;
      grid-template-columns: auto auto;
      justify-content: end;
      padding-inline: var(--s3);
      text-align: right;
    }
    .totals dd {
      margin: 0;
    }
    @media (max-width: 700px) {
      .totals {
        padding-inline: var(--s1);
      }
    }
    .strong {
      font-weight: var(--strong);
    }
  `,
})
export class DraftComponent {
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly files = pageFiles('draft', () => this.id());
  protected readonly problem = documentsProblem;
  protected readonly asking = signal(false);
  protected readonly discarding = signal(false);
  protected readonly refused = signal<ApiError | null>(null);

  protected readonly draft = resource({ params: () => this.id(), loader: ({ params }) => oneDraft(this.#api, params) });
  readonly #names = resource({
    loader: async () => new Map((await chart(this.#api).catch(() => [])).map(({ code, name }) => [code, name])),
  });

  protected readonly failure = computed(() => {
    const error = this.draft.error();
    return error instanceof ApiError ? error : error && badAnswer();
  });

  readonly #became = resource({
    params: () => (this.failure()?.status === 404 ? this.id() : undefined),
    loader: ({ params }) => becameOfDraft(this.#api, params),
  });

  protected readonly gone = computed(() => (this.failure()?.status === 404 && this.#became.hasValue() ? goneDraft(this.#became.value()) : undefined));

  protected readonly view = computed(() => {
    const now = this.#session.state();
    if (!this.draft.hasValue() || now.kind !== 'signed-in') return undefined;
    const { currency, decimals, timeZone } = now.session;
    return draftView(this.draft.value(), this.#names.value() ?? new Map(), { currency, decimals, today: today(timeZone) });
  });

  protected readonly mayApprove = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayApprove(now.session.permissions);
  });

  protected readonly mayDiscard = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayDiscard(now.session.permissions);
  });

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    this.refused.set(null);
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(asking ? '[data-keep]' : '[data-ask]')?.focus(), { injector: this.#injector });
  }

  protected async discard(): Promise<void> {
    this.discarding.set(true);
    try {
      await discardDraft(this.#api, this.id());
      await this.#router.navigate(['/purchases/bills'], { queryParams: { show: 'drafts' } });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) this.draft.reload();
      else this.refused.set(error);
    } finally {
      this.discarding.set(false);
    }
  }
}
