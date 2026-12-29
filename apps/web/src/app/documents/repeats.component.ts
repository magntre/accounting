import { afterNextRender, Component, computed, ElementRef, inject, Injector } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { mayDiscard, type DraftBooks } from './draft-view.ts';
import { documentsProblem } from './documents-view.ts';
import { RepeatsStore } from './repeats-state.ts';
import { repeatRow } from './repeats-view.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';
import { ANNOUNCER, found } from '../../../../../libs/web/src/announcer.ts';

@Component({
  selector: 'app-repeats',
  imports: [NoticeComponent, RouterLink, SayDirective],
  template: `
    @let now = store.list();
    @let stopping = store.stopping();
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading repeating bills…</p>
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
        @if (mayStop()) {
          <p class="new"><a routerLink="/purchases/bills/repeats/new">New repeating bill</a></p>
        }
        @if (rows().length) {
          <ul>
            @for (row of rows(); track row.id) {
              <li>
                <div class="what">
                  <strong>{{ row.name }}</strong>
                  <span>{{ row.often }}</span>
                  <span class="muted">{{ row.span }}</span>
                </div>
                <span class="amount">{{ row.total }}</span>
                <div class="state">
                  @if (mayStop() && row.state !== 'Stopped' && stopping?.id !== row.id) {
                    <a [routerLink]="['/purchases/bills/repeats', row.id]" [attr.aria-label]="'Change ' + row.name + ', ' + row.often">Change</a>
                  }
                  @if (row.state) {
                    <span class="muted" tabindex="-1" [attr.data-state]="row.id">{{ row.state }}</span>
                  } @else if (mayStop() && stopping?.id !== row.id) {
                    <button type="button" class="quiet" [attr.data-stop]="row.id" [attr.aria-label]="'Stop ' + row.name + ', ' + row.often" (click)="ask(row.id, '[data-keep]')">Stop</button>
                  }
                </div>
                @if (stopping && stopping.id === row.id) {
                  <div class="asking">
                    @if (stopping.step === 'failed') {
                      <app-notice wrong>{{ problem(stopping.error) }}</app-notice>
                    }
                    <p>Stop this repeating bill? No more drafts are made, not even one that is due but not in Drafts yet. Those already made stay. It cannot be started again.</p>
                    <div class="bar">
                      <button type="button" [disabled]="stopping.step === 'sending'" (click)="stop(row.id)">Stop it</button>
                      <button type="button" class="quiet" data-keep [disabled]="stopping.step === 'sending'" (click)="ask(null, '[data-stop=&quot;' + row.id + '&quot;]')">Keep it</button>
                    </div>
                  </div>
                }
              </li>
            }
          </ul>
        } @else {
          <p appSay>No repeating bills.</p>
        }
      }
    }
  `,
  styles: `
    p,
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: grid;
      grid-template-columns: 1fr auto 9rem;
      gap: var(--s2) var(--s4);
      align-items: center;
      padding: var(--s3);
      border-bottom: 1px solid var(--rim);
    }
    .what {
      display: grid;
    }
    .state {
      justify-self: end;
      display: flex;
      gap: var(--s3);
      align-items: center;
    }
    .state a {
      font-size: var(--label);
    }
    .new {
      padding: 0 var(--s3) var(--s2);
    }
    .asking {
      grid-column: 1 / -1;
      display: grid;
      gap: var(--s2);
    }
    @media (max-width: 700px) {
      li {
        grid-template-columns: 1fr auto;
        padding-inline: var(--s1);
      }
      .state {
        grid-column: 1 / -1;
      }
    }
  `,
})
export class RepeatsComponent {
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #announcer = inject(ANNOUNCER);
  protected readonly store = new RepeatsStore(inject(API));
  protected readonly problem = documentsProblem;

  protected readonly rows = computed(() => {
    const now = this.store.list();
    const session = this.#session.state();
    if (now.kind !== 'ready' || session.kind !== 'signed-in') return [];
    const { currency, decimals, timeZone } = session.session;
    const books: DraftBooks = { currency, decimals, today: today(timeZone) };
    return now.repeats.map((repeat) => repeatRow(repeat, books));
  });

  protected readonly mayStop = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayDiscard(now.session.permissions);
  });

  constructor() {
    void this.#load();
  }

  async #load(): Promise<void> {
    await this.store.load();
    const now = this.store.list();
    if (now.kind === 'ready' && now.repeats.length) this.#announcer.say(found(now.repeats.length, false, 'repeating bill', 'repeating bills'));
  }

  protected ask(id: string | null, then: string): void {
    this.store.ask(id);
    this.#focus(then);
  }

  protected async stop(id: string): Promise<void> {
    await this.store.stop();
    this.#focus(this.store.stopping() ? '[data-keep]' : `[data-state="${CSS.escape(id)}"]`);
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
