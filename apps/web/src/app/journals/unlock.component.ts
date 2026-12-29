import { Component, computed, effect, inject, output } from '@angular/core';
import { clock } from '../../../../../libs/web/src/format.ts';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { AuthenticatorStore } from '../settings/authenticator-state.ts';
import { codeProblem } from '../settings/authenticator-texts.ts';
import { API } from '../services.ts';
import { journalSession } from './session.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-unlock',
  imports: [NoticeComponent, RouterLink, SayDirective],
  template: `
    @let now = store.view();
    @let step = store.step();
    @if (step.kind === 'refused') {
      <app-notice wrong>{{ step.words }}</app-notice>
    }
    @switch (now.kind) {
      @case ('failed') {
        <app-notice wrong>{{ problem(now.error) }}</app-notice>
        <p><button type="button" (click)="store.load()">Try again</button></p>
      }
      @case ('ready') {
        @if (!now.state.setUp) {
          <app-notice wrong>This server is not set up for authenticator codes, so journals cannot be written here. Ask the person who runs the server.</app-notice>
        } @else if (!now.state.enrolled) {
          <app-notice>Writing and undoing journals needs a code from an authenticator app. <a routerLink="/account">Set one up under Your account</a>.</app-notice>
        } @else if (now.state.unlockedUntil) {
          <p class="muted" appSay>Journals are unlocked until {{ time(now.state.unlockedUntil) }}.</p>
        } @else {
          <form novalidate (submit)="unlock($event, code)" aria-label="Unlock journals">
            <p>Journals are locked. Type the six-digit code from your authenticator app.</p>
            @if (now.state.waitUntil) {
              <p>Codes are not taken until {{ time(now.state.waitUntil) }}.</p>
            }
            <label>Code <input #code inputmode="numeric" autocomplete="one-time-code" maxlength="12" /></label>
            <button type="submit" class="go" [disabled]="step.kind === 'sending'">Unlock for 15 minutes</button>
          </form>
        }
      }
    }
  `,
  styles: `
    :host,
    form {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    form {
      align-items: start;
    }
  `,
})
export class UnlockComponent {
  readonly opened = output<void>();
  readonly #session = journalSession();
  protected readonly store = new AuthenticatorStore(inject(API), () => this.#session.timeZone());

  readonly unlocked = computed(() => {
    const now = this.store.view();
    return now.kind === 'ready' && !!now.state.unlockedUntil;
  });

  constructor() {
    void this.store.load();
    effect((onCleanup) => {
      const now = this.store.view();
      if (now.kind !== 'ready') return;
      const ends = now.state.unlockedUntil ?? now.state.waitUntil;
      if (!ends) return;
      const timer = setTimeout(() => void this.store.refresh(), Math.max(Date.parse(ends) - Date.now() + 1000, 15_000));
      onCleanup(() => clearTimeout(timer));
    });
  }

  refresh(): Promise<void> {
    return this.store.refresh();
  }

  protected time(instant: string): string {
    return clock(instant, this.#session.timeZone());
  }

  protected problem(error: Parameters<typeof codeProblem>[0]): string {
    return codeProblem(error, this.#session.timeZone());
  }

  protected async unlock(event: Event, code: HTMLInputElement): Promise<void> {
    event.preventDefault();
    await this.store.unlock(code.value);
    if (this.store.step().kind === 'done') this.opened.emit();
    else code.select();
  }
}
