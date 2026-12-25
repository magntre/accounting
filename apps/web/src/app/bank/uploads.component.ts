import { afterNextRender, Component, computed, effect, ElementRef, inject, Injector, input, untracked } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { UploadsStore } from './uploads-state.ts';
import { removalProblem, removedWords, uploadRows } from './uploads-texts.ts';

@Component({
  selector: 'app-bank-uploads',
  imports: [NoticeComponent],
  template: `
    @let now = store.list();
    @let removal = store.removal();
    <h2 tabindex="-1">Taken in before</h2>
    @if (removal.kind === 'removed') {
      <app-notice>{{ removedWords(removal.lines) }}</app-notice>
    }
    @if (removal.kind === 'failed') {
      <app-notice wrong>
        {{ removalProblem(removal.error) }}
        @if (removal.error.requestId) {
          Reference: {{ removal.error.requestId }}
        }
      </app-notice>
    }
    @switch (now.kind) {
      @case ('loading') {
        <p class="muted" role="status">Loading the list…</p>
      }
      @case ('failed') {
        <app-notice wrong>
          The list could not be loaded.
          @if (now.error.requestId) {
            Reference: {{ now.error.requestId }}
          }
        </app-notice>
        <button type="button" (click)="store.load()">Try again</button>
      }
      @case ('ready') {
        @if (now.uploads.length) {
          <table class="rows">
            <caption class="muted">Newest first</caption>
            <thead>
              <tr>
                <th scope="col">Taken in</th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.id) {
                <tr>
                  <td class="details">
                    {{ row.what }}
                    <span>{{ row.covered }}</span>
                    <span class="muted">{{ row.counts }}</span>
                    @if (row.note) {
                      <span class="muted">{{ row.note }}</span>
                    }
                    @if (removal.kind === 'asking' && removal.upload === row.id) {
                      <span class="question">{{ row.question }}</span>
                      <span class="actions">
                        <button type="button" class="confirm" (click)="remove()">Remove</button>
                        <button type="button" class="keep" (click)="keep(row.id)">Keep</button>
                      </span>
                    } @else if (row.removable) {
                      <button type="button" class="quiet" [attr.data-upload]="row.id" [attr.aria-label]="'Remove: ' + row.what + ', ' + row.covered" [disabled]="removal.kind === 'sending'" (click)="ask(row.id)">Remove</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
          @if (now.problem) {
            <app-notice wrong>The older ones could not be loaded.</app-notice>
          }
          @if (now.next) {
            <button type="button" (click)="store.older()">Show older</button>
          }
        } @else {
          <p>Nothing has been taken into this account yet.</p>
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    h2 {
      margin: var(--s3) 0 0;
      font-size: var(--body);
      font-weight: var(--strong);
    }
    table {
      align-self: stretch;
    }
    .details span {
      display: block;
      font-size: var(--label);
      font-weight: 400;
    }
    .details .question {
      font-size: var(--body);
    }
    .details .actions {
      display: flex;
      gap: var(--s3);
      margin-top: var(--s2);
    }
  `,
})
export class BankUploadsComponent {
  readonly account = input.required<string>();
  readonly taken = input<string | null>(null);
  protected readonly store = new UploadsStore(inject(API));
  protected readonly removalProblem = removalProblem;
  protected readonly removedWords = removedWords;
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #year = new Date().getFullYear();

  protected readonly rows = computed(() => {
    const now = this.store.list();
    const session = this.#session.state();
    const zone = session.kind === 'signed-in' ? session.session.timeZone : 'UTC';
    return now.kind === 'ready' ? uploadRows(now.uploads, zone, this.#year) : [];
  });

  readonly #shown = computed(() => ({ account: this.account(), taken: this.taken() }));

  constructor() {
    effect(() => {
      const { account } = this.#shown();
      untracked(() => void this.store.show(account));
    });
  }

  protected ask(upload: string): void {
    this.store.ask(upload);
    this.#focus('.keep');
  }

  protected keep(upload: string): void {
    this.store.keep();
    this.#focus(`[data-upload="${CSS.escape(upload)}"]`);
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }

  protected async remove(): Promise<void> {
    await this.store.remove();
    this.#host.nativeElement.querySelector<HTMLElement>('h2')?.focus();
  }
}
