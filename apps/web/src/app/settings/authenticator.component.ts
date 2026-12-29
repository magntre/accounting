import { afterNextRender, Component, effect, ElementRef, inject, Injector } from '@angular/core';
import { clock } from '../../../../../libs/web/src/format.ts';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { AuthenticatorStore } from './authenticator-state.ts';
import { codeProblem, grouped } from './authenticator-texts.ts';
import { QrComponent } from './qr.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-authenticator',
  imports: [NoticeComponent, QrComponent, PageComponent, RouterLink, SayDirective],
  template: `
    @let now = store.view();
    @let step = store.step();
    @let enrolment = store.enrolment();
    @let busy = step.kind === 'sending';
    <app-page heading="Your account">
      <h2>Authenticator</h2>
      <p class="muted">An authenticator app on your phone shows a new six-digit code every half minute. A code unlocks journals made by hand for 15 minutes, and one is asked for when you allow an assistant.</p>
      @if (step.kind === 'done' && step.words) {
        <app-notice>{{ step.words }}</app-notice>
      }
      @if (step.kind === 'refused') {
        <app-notice wrong>{{ step.words }}</app-notice>
      }
      @if (store.replaced()) {
        <app-notice>Your new authenticator is set up. Every sign-in of yours has ended, this one too.</app-notice>
        <p><button class="go" type="button" (click)="signInAgain()">Sign in again</button></p>
      } @else if (enrolment) {
        <h3>Add this to your app</h3>
        <p>Scan this with the app’s camera:</p>
        <app-qr [text]="enrolment.uri" label="QR code that adds this account to an authenticator app" />
        <p><a [href]="enrolment.uri">Open in an authenticator app on this device</a></p>
        <p>Or add an account in the app by hand, with this key, as a time-based code:</p>
        <p class="key">{{ grouped(enrolment.secret) }}</p>
        <form novalidate (submit)="confirm($event)">
          <label>Code from the app <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" /></label>
          <p><button class="go" type="submit" [disabled]="busy">Confirm</button></p>
        </form>
      } @else {
        @switch (now.kind) {
          @case ('loading') {
            <p class="muted" role="status">Loading…</p>
          }
          @case ('failed') {
            <app-notice wrong>{{ problem(now.error) }}</app-notice>
            <p><button type="button" (click)="store.load()">Try again</button></p>
          }
          @case ('ready') {
            @if (!now.state.setUp) {
              <p>This server is not set up for authenticator codes. Ask the person who runs the server.</p>
            } @else if (!now.state.enrolled) {
              <h3>Set it up</h3>
              <form novalidate (submit)="start($event)">
                @if (now.state.enrolWithoutCode) {
                  <p>You have just signed in with a one-time code, so no set-up code is needed.</p>
                } @else {
                  <label>Set-up code <input name="code" autocomplete="off" maxlength="64" aria-describedby="code-help" /></label>
                  <p class="muted" id="code-help">Ask the person who runs the server for one. It lasts 10 minutes.</p>
                }
                <p><button class="go" type="submit" [disabled]="busy">Set up</button></p>
              </form>
            } @else {
              @if (now.state.unlockedUntil) {
                <p appSay>Journals are <strong>unlocked</strong> until {{ time(now.state.unlockedUntil) }}.</p>
                <p><button type="button" [disabled]="busy" (click)="store.lock()">Lock now</button></p>
              } @else {
                <p appSay>Journals are <strong>locked</strong>.</p>
                @if (now.state.waitUntil) {
                  <p>Codes are not taken until {{ time(now.state.waitUntil) }}.</p>
                }
                <form novalidate (submit)="unlock($event)">
                  <label>Code from the app <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" /></label>
                  <p><button class="go" type="submit" [disabled]="busy">Unlock</button></p>
                </form>
              }
              <details>
                <summary>Use another phone or app</summary>
                <form novalidate (submit)="start($event)">
                  <label>Set-up code <input name="code" autocomplete="off" maxlength="64" aria-describedby="again-help" /></label>
                  <p class="muted" id="again-help">Ask the person who runs the server for one. The old app keeps working until the new one is confirmed.</p>
                  <p><button type="submit" [disabled]="busy">Set up again</button></p>
                </form>
              </details>
            }
          }
        }
      }
      <h2>Assistants</h2>
      <p><a routerLink="/settings/assistants">See and end what AI assistants may read</a></p>
    </app-page>
  `,
  styles: `
    h2,
    h3,
    p {
      margin: 0;
    }
    h3 {
      font-size: 1rem;
    }
    form {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      max-width: 20rem;
      padding-top: var(--s2);
    }
    .key {
      font-size: 1.25rem;
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.05em;
      overflow-wrap: anywhere;
      user-select: all;
    }
  `,
})
export class AuthenticatorComponent {
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  protected readonly store = new AuthenticatorStore(inject(API), () => this.#timeZone());
  protected readonly grouped = grouped;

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

  protected time(instant: string): string {
    return clock(instant, this.#timeZone());
  }

  protected problem(error: Parameters<typeof codeProblem>[0]): string {
    return codeProblem(error, this.#timeZone());
  }

  protected async start(event: Event): Promise<void> {
    await this.store.start(this.#code(event));
    this.#focus('input[name="code"]');
  }

  protected async confirm(event: Event): Promise<void> {
    await this.store.confirm(this.#code(event));
    this.#focus(this.store.enrolment() ? 'input[name="code"]' : 'h1');
  }

  protected async unlock(event: Event): Promise<void> {
    await this.store.unlock(this.#code(event));
    this.#focus(this.store.step().kind === 'done' ? 'h1' : 'input[name="code"]');
  }

  protected async signInAgain(): Promise<void> {
    await this.#session.signOut();
    await this.#router.navigateByUrl('/signin');
  }

  #code(event: Event): string {
    event.preventDefault();
    return (event.target as HTMLFormElement).querySelector('input')?.value ?? '';
  }

  #timeZone(): string {
    const session = this.#session.state();
    return session.kind === 'signed-in' ? session.session.timeZone : 'UTC';
  }

  #focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
