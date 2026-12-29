import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { Router } from '@angular/router';
import { levelsShown } from '../../../../../libs/api/src/assistant-ticks.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { API, SESSION } from '../services.ts';
import { NoAuthenticatorComponent } from '../settings/no-authenticator.component.ts';
import { allowMore, connections, keep, type AssistantScope } from './assistants-api.ts';
import { consentProblem, hostOf, newSince } from './assistants-texts.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-allow-more',
  imports: [NoAuthenticatorComponent, NoticeComponent, PageComponent, SayDirective],
  template: `
    <app-page heading="Allow more?">
      @if (problem(); as words) {
        <app-notice wrong>{{ words }}</app-notice>
      }
      @if (list.isLoading()) {
        <p class="muted" role="status">Loading…</p>
      } @else if (list.error()) {
        <app-notice wrong>We could not load the connection.</app-notice>
        <button type="button" (click)="list.reload()">Try again</button>
      } @else if (wanted(); as connection) {
        <p>This was added to what you ticked after you allowed <strong>{{ host(connection.client) }}</strong>:</p>
        <ul>
          @for (words of added(connection.scopes, connection.levels); track words) {
            <li>{{ words }}</li>
          }
        </ul>
        <p>Until you allow it, it keeps to what it could do before. Allowing changes nothing else: the same ticks, ending on the same day.</p>
        <form novalidate (submit)="allow($event, connection.id, connection.scopes)">
          <label>Code from your authenticator app <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" /></label>
          <app-no-authenticator ending=", then come back to this page" />
          <p class="answers">
            <button class="go" type="submit" [disabled]="busy()">Allow</button>
            <button type="button" [disabled]="busy()" (click)="refuse(connection.id)">Cancel</button>
          </p>
        </form>
      } @else {
        <p appSay>There is nothing more to allow for this connection.</p>
      }
    </app-page>
  `,
  styles: `
    p,
    ul {
      margin: 0;
    }
    form {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      max-width: 34rem;
    }
    form > label {
      max-width: 20rem;
    }
    .answers {
      display: flex;
      gap: var(--s3);
    }
  `,
})
export class AllowMoreComponent {
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  protected readonly list = resource({ loader: () => connections(this.#api) });
  protected readonly wanted = computed(() =>
    this.list.value()?.connections.find((each) => each.id === this.id() && each.yours && newSince(each.scopes, each.levels).length),
  );
  protected readonly problem = signal<string | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly host = hostOf;
  protected readonly added = newSince;

  protected allow(event: Event, id: string, scopes: AssistantScope[]): void {
    event.preventDefault();
    const code = String(new FormData(event.target as HTMLFormElement).get('code') ?? '');
    void this.#send(() => allowMore(this.#api, id, code, levelsShown(scopes)));
  }

  protected refuse(id: string): void {
    void this.#send(() => keep(this.#api, id));
  }

  async #send(send: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.problem.set(undefined);
    try {
      await send();
      await this.#router.navigate(['/settings/assistants']);
    } catch (error) {
      const state = this.#session.state();
      const timeZone = state.kind === 'signed-in' ? state.session.timeZone : 'UTC';
      this.problem.set(error instanceof ApiError ? consentProblem(error, timeZone) : 'Something went wrong. Try again.');
      this.busy.set(false);
    }
  }
}
