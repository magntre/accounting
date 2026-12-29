import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { ANNOUNCER, found } from '../../../../../libs/web/src/announcer.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API } from '../services.ts';
import { contactsProblem, ContactsStore } from './contacts-state.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-contacts',
  imports: [NoticeComponent, PageComponent, RouterLink, SayDirective],
  template: `
    @let now = store.list();
    <app-page heading="Contacts">
      <button action type="button" class="go" (click)="add()">Add a contact</button>
      <p say class="muted">Your customers and suppliers, in one list.</p>
      <form bar class="bar" role="search" (submit)="find($event, search.value)">
        <label>
          Search by name
          <input #search type="search" maxlength="200" autocomplete="off" />
        </label>
        <button type="submit">Search</button>
      </form>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading contacts…</p>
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
          @if (now.contacts.length) {
            <table class="rows">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col" class="wide">Email</th>
                  <th scope="col" class="wide">Source</th>
                </tr>
              </thead>
              <tbody>
                @for (contact of now.contacts; track contact.id) {
                  <tr>
                    <td class="details">
                      <a [routerLink]="contact.id">{{ contact.name }}</a>
                      @if (contact.email) {
                        <span class="muted small">{{ contact.email }}</span>
                      }
                      @if (contact.fromSender) {
                        <span class="muted small">From another system</span>
                      }
                    </td>
                    <td class="wide email holds-names">{{ contact.email }}</td>
                    <td class="wide muted">{{ contact.fromSender ? 'From another system' : '' }}</td>
                  </tr>
                }
              </tbody>
            </table>
          } @else if (now.search) {
            <p appSay>No contact has that in its name.</p>
          } @else {
            <p>No contacts yet.</p>
          }
          @if (now.next !== null) {
            @if (now.more !== 'idle' && now.more !== 'reading') {
              <app-notice wrong>
                {{ problem(now.more) }}
                @if (now.more.requestId) {
                  Reference: {{ now.more.requestId }}
                }
              </app-notice>
            }
            <p><button type="button" [disabled]="now.more === 'reading'" (click)="store.more()">Show more</button></p>
          }
        }
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0;
    }
    .details > span {
      display: block;
      font-weight: 400;
    }
    .email {
      overflow-wrap: anywhere;
    }
    @media (min-width: 701px) {
      .small {
        display: none !important;
      }
      .rows .details {
        width: 50%;
      }
      input[type='search'] {
        width: 20rem;
      }
    }
    @media (max-width: 700px) {
      .wide {
        display: none;
      }
    }
  `,
})
export class ContactsComponent {
  protected readonly store = new ContactsStore(inject(API));
  protected readonly problem = contactsProblem;
  readonly #router = inject(Router);
  readonly #route = inject(ActivatedRoute);
  readonly #announcer = inject(ANNOUNCER);

  constructor() {
    void this.store.load('');
  }

  protected add(): void {
    void this.#router.navigate(['new'], { relativeTo: this.#route });
  }

  protected find(event: Event, search: string): void {
    event.preventDefault();
    void this.#search(search.trim());
  }

  async #search(search: string): Promise<void> {
    await this.store.load(search);
    const now = this.store.list();
    if (now.kind === 'ready' && now.search === search && now.contacts.length) {
      this.#announcer.say(found(now.contacts.length, now.next !== null, 'contact', 'contacts'));
    }
  }
}
