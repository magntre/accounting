import { Component, inject, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { ApiError } from '../api.ts';
import { API, SESSION } from '../services.ts';
import { authenticator, dismissRefused, type Authenticator } from './authenticator-api.ts';
import { refusedWords } from './authenticator-texts.ts';

@Component({
  selector: 'app-refused-codes',
  imports: [NoticeComponent],
  template: `
    @if (refused(); as codes) {
      <app-notice wrong>
        <span>
          {{ words(codes) }}
          @if (kept()) {
            This notice could not be dismissed. Try again.
          }
        </span>
        <button type="button" (click)="dismiss(codes.last)">Dismiss</button>
      </app-notice>
    }
  `,
  styles: `
    app-notice {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s2) var(--s3);
    }
    span {
      flex: 1 1 20rem;
    }
  `,
})
export class RefusedCodesComponent {
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  protected readonly refused = signal<Authenticator['refusedCodes']>(null);
  protected readonly kept = signal(false);

  constructor() {
    void this.#read();
  }

  protected words(codes: NonNullable<Authenticator['refusedCodes']>): string {
    const session = this.#session.state();
    return refusedWords(codes, session.kind === 'signed-in' ? session.session.timeZone : 'UTC');
  }

  protected async dismiss(through: string): Promise<void> {
    this.kept.set(false);
    try {
      await dismissRefused(this.#api, through);
      this.refused.set(null);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.kept.set(true);
    }
  }

  async #read(): Promise<void> {
    try {
      this.refused.set((await authenticator(this.#api)).refusedCodes);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
    }
  }
}
