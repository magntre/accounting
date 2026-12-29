import { Component, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ApiError } from '../api.ts';
import { API, SESSION } from '../services.ts';
import { connections, end } from './assistants-api.ts';
import { dayOf, hostOf, mayPrepare, mayRead, newSince } from './assistants-texts.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-assistants',
  imports: [NoticeComponent, PageComponent, RouterLink, SayDirective],
  template: `
    <app-page heading="Assistants">
      <p say class="muted">AI assistants that may read these books. What they read leaves this server.</p>
      @if (failed()) {
        <app-notice wrong>That did not work. Try again.</app-notice>
      }
      @if (list.error()) {
        <app-notice wrong>We could not load the connections.</app-notice>
        <button type="button" (click)="list.reload()">Try again</button>
      } @else if (list.hasValue()) {
        @let now = list.value();
        @if (now.connections.length) {
          <table class="rows">
            <thead>
              <tr>
                <th scope="col">Assistant</th>
                <th scope="col"><span class="hidden">End</span></th>
              </tr>
            </thead>
            <tbody>
              @for (connection of now.connections; track connection.id) {
                <tr>
                  <td>
                    <strong>{{ host(connection.client) }}</strong>
                    <span>May read: {{ reads(connection.scopes) }}</span>
                    @if (prepares(connection.scopes)) {
                      <span>May prepare bookings for you to confirm</span>
                    }
                    @if (connection.yours) {
                      @if (added(connection.scopes, connection.levels); as words) {
                        @if (words.length) {
                          <span>Added since you allowed it: {{ words.join(' ') }} It gets this only if you allow it.</span>
                          <a [routerLink]="['/assistants/more', connection.id]">See and allow</a>
                        }
                      }
                    }
                    <span class="muted small">Allowed by {{ connection.user }} on {{ day(connection.allowed) }}, ends {{ day(connection.ends) }} or sooner if unused</span>
                  </td>
                  <td class="end">
                    <button type="button" [disabled]="ending() === connection.id" [attr.aria-label]="'End what ' + host(connection.client) + ' may read'" (click)="end(connection.id)">End</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p appSay>No assistant is connected.</p>
        }
        @if (now.address) {
          <p>To connect one, add this address in your assistant, as a connector that signs in:</p>
          <p class="address">{{ now.address }}</p>
        } @else {
          <p>This server does not take new assistants. Ask the person who runs the server.</p>
        }
      } @else {
        <p class="muted" role="status">Loading…</p>
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0;
    }
    td > span {
      display: block;
    }
    .small {
      font-size: var(--label);
    }
    .end {
      width: 1%;
      text-align: right;
    }
    .address {
      overflow-wrap: anywhere;
      user-select: all;
    }
    .hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  `,
})
export class AssistantsComponent {
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  protected readonly list = resource({ loader: () => connections(this.#api) });
  protected readonly ending = signal<string | undefined>(undefined);
  protected readonly failed = signal(false);
  protected readonly host = hostOf;
  protected readonly reads = mayRead;
  protected readonly prepares = mayPrepare;
  protected readonly added = newSince;

  protected day(instant: string): string {
    const state = this.#session.state();
    return dayOf(instant, state.kind === 'signed-in' ? state.session.timeZone : 'UTC');
  }

  protected async end(id: string): Promise<void> {
    this.ending.set(id);
    this.failed.set(false);
    try {
      await end(this.#api, id);
    } catch (error) {
      this.failed.set(!(error instanceof ApiError && error.status === 404));
    }
    this.ending.set(undefined);
    this.list.reload();
  }
}
