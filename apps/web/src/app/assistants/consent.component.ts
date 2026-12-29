import { Component, inject, input, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { levelsShown } from '../../../../../libs/api/src/assistant-ticks.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { API, SESSION } from '../services.ts';
import { allow, asked, cancel, type AssistantScope } from './assistants-api.ts';
import { consentProblem, hostOf, offered } from './assistants-texts.ts';
import { NoAuthenticatorComponent } from '../settings/no-authenticator.component.ts';

@Component({
  selector: 'app-consent',
  imports: [NoAuthenticatorComponent, NoticeComponent, PageComponent, RouterLink],
  template: `
    @let now = session.state();
    <app-page heading="Allow an assistant?">
      @if (problem(); as words) {
        <app-notice wrong>{{ words }}</app-notice>
      }
      @if (request.isLoading()) {
        <p class="muted" role="status">Loading…</p>
      } @else if (request.error()) {
        <app-notice wrong>{{ words(request.error()) }}</app-notice>
        <button type="button" (click)="request.reload()">Try again</button>
      } @else if (request.value(); as wanted) {
        <p>An assistant that calls itself <strong>{{ wanted.name ?? 'nothing' }}</strong> asks to read the books of <strong>{{ now.kind === 'signed-in' ? (now.session.businessName ?? 'this business') : '' }}</strong>. It chose that name itself, and we have not checked it.</p>
        <dl>
          <dt>The name comes from</dt>
          <dd>{{ host(wanted.client) }}</dd>
          <dt>Your answer goes to</dt>
          <dd>{{ wanted.redirectHost }}</dd>
          <dt>You are signed in as</dt>
          <dd>{{ now.kind === 'signed-in' ? now.session.user.name : '' }}</dd>
        </dl>
        @if (wanted.local) {
          <app-notice wrong>The answer goes to a program on this computer, and any program on it could be asking.</app-notice>
        }
        <p>Continue only if you started this yourself just now.</p>
        <form novalidate (submit)="answer($event)">
          <fieldset>
            <legend>What it may do</legend>
            @for (choice of choices(wanted.scopes); track choice.scope) {
              <label class="check">
                <input type="checkbox" [name]="choice.scope" [checked]="choice.ticked" [attr.aria-describedby]="choice.scope" />
                {{ choice.label }}
              </label>
              <div class="about muted" [id]="choice.scope">
                <p>{{ choice.reads }}</p>
                @if (choice.warning) {
                  <p><strong>Take care:</strong> {{ choice.warning }}</p>
                }
              </div>
            } @empty {
              <p>It asks for nothing this server gives yet.</p>
            }
          </fieldset>
          <p>It cannot book or change anything itself: what it prepares waits until you confirm it. What it reads leaves this server and goes to whoever runs the assistant.</p>
          <p>It lasts up to 90 days, and ends sooner if it is not used for 30 days. You can end it any time under Settings, Assistants.</p>
          @if (choices(wanted.scopes).length) {
            <label>Code from your authenticator app <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" /></label>
            <app-no-authenticator ending=", then start again from your assistant" />
          }
          <p class="answers">
            @if (choices(wanted.scopes).length) {
              <button class="go" type="submit" [disabled]="busy()">Allow</button>
            }
            <button type="button" [disabled]="busy()" (click)="refuse()">Cancel</button>
          </p>
        </form>
      }
    </app-page>
  `,
  styles: `
    p,
    dl,
    dd {
      margin: 0;
    }
    dl {
      display: grid;
      grid-template-columns: max-content minmax(0, 1fr);
      gap: var(--s1) var(--s4);
      overflow-wrap: anywhere;
    }
    dt {
      color: var(--ink-2);
    }
    form,
    fieldset {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      max-width: 34rem;
      margin: 0;
      padding: 0;
      border: 0;
    }
    legend {
      padding: 0;
      font-weight: var(--strong);
    }
    .about {
      padding-left: calc(1rem + var(--s2));
      margin-top: calc(-1 * var(--s3) - var(--s2));
      font-size: var(--label);
    }
    form > label:not(.check) {
      max-width: 20rem;
    }
    .answers {
      display: flex;
      gap: var(--s3);
    }
  `,
})
export class ConsentComponent {
  readonly id = input.required<string>();
  protected readonly session = inject(SESSION);
  readonly #api = inject(API);
  protected readonly request = resource({ params: () => this.id(), loader: ({ params }) => asked(this.#api, params) });
  protected readonly problem = signal<string | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly host = hostOf;

  protected choices(scopes: readonly AssistantScope[]) {
    return offered.filter(({ scope }) => scopes.includes(scope));
  }

  protected words(error: unknown): string {
    const state = this.session.state();
    const timeZone = state.kind === 'signed-in' ? state.session.timeZone : 'UTC';
    return error instanceof ApiError ? consentProblem(error, timeZone) : 'Something went wrong. Try again.';
  }

  protected answer(event: Event): void {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    const ticked = offered.map(({ scope }) => scope).filter((scope) => form.has(scope));
    if (!ticked.length) {
      this.problem.set('Tick what it may do, or press Cancel.');
      return;
    }
    if (ticked.includes('books.prepare') && !ticked.includes('books.bank')) {
      this.problem.set('Preparing bookings needs the bank lines ticked too.');
      return;
    }
    const code = String(form.get('code') ?? '');
    void this.#leave(() => allow(this.#api, this.id(), code, ticked, levelsShown(ticked)));
  }

  protected refuse(): void {
    void this.#leave(() => cancel(this.#api, this.id()));
  }

  async #leave(send: () => Promise<string>): Promise<void> {
    this.busy.set(true);
    this.problem.set(undefined);
    try {
      location.assign(await send());
    } catch (error) {
      this.problem.set(this.words(error));
      this.busy.set(false);
    }
  }
}
