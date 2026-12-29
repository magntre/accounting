import { Component, computed, effect, ElementRef, inject, Injector, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API, SESSION } from '../services.ts';
import { PeopleStore } from './people-state.ts';
import { numbers, roleSaid, type Fields } from './people.ts';

@Component({
  selector: 'app-people',
  imports: [NoticeComponent, PageComponent, RouterLink],
  template: `
    <app-page heading="People">
      @let now = store.state();
      @if (now.kind === 'failed') {
        <app-notice wrong>
          The people could not be loaded.
          @if (now.reference) {
            Reference: {{ now.reference }}
          }
        </app-notice>
        <button type="button" (click)="store.reload()">Try again</button>
      } @else if (now.kind === 'ready') {
        @if (now.view.people.length) {
          <table class="rows">
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Name</th>
                <th scope="col">Role</th>
              </tr>
            </thead>
            <tbody>
              @for (person of now.view.people; track person.code) {
                <tr>
                  <td>{{ person.code }}</td>
                  <td>
                    @if (mayManage) {
                      <a routerLink="/person" [queryParams]="{ code: person.code }">{{ person.name }}</a>
                    } @else {
                      {{ person.name }}
                    }
                  </td>
                  <td>
                    @for (role of person.employments; track role.role + role.start) {
                      <div>{{ said(role) }}</div>
                    } @empty {
                      <span class="muted">No role yet</span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p>Nobody is on record yet.</p>
        }
        @if (mayManage) {
          @if (!now.adding) {
            <p><button type="button" data-opener="add" (click)="store.open(true)">Add a person</button></p>
          } @else {
            <form (submit)="save($event)">
              <h2>Add a person</h2>
              <label>
                Code, your own short one, such as E1
                <input #first name="code" autocomplete="off" maxlength="20" />
              </label>
              <label>
                Name
                <input name="name" autocomplete="off" maxlength="100" />
              </label>
              <label>
                Date of birth
                <input name="born" type="date" />
              </label>
              @for (number of numbers; track number.key) {
                <fieldset>
                  <legend>{{ number.label }}</legend>
                  <label class="check"><input type="radio" [name]="number.key + 'State'" value="given-and-valid" /> They have given it and it is valid</label>
                  <label class="check"><input type="radio" [name]="number.key + 'State'" value="not-given" /> They have not given it</label>
                  <div class="given">
                    <p class="muted">The full number is not stored here.</p>
                    <label>
                      Last {{ number.digits }} digits
                      <input [name]="number.key + 'Digits'" inputmode="numeric" autocomplete="off" [attr.maxlength]="number.digits" />
                    </label>
                    <label>
                      Where you keep the full number, such as folder-3
                      <input [name]="number.key + 'Reference'" autocomplete="off" maxlength="64" />
                    </label>
                  </div>
                </fieldset>
              }
              @if (now.problem) {
                <app-notice wrong>{{ now.problem }}</app-notice>
              }
              <p class="actions">
                <button class="go" type="submit" [disabled]="now.busy">Save</button>
                <button type="button" (click)="cancel()">Cancel</button>
              </p>
            </form>
          }
        }
      } @else {
        <p class="muted" role="status">Loading…</p>
      }
    </app-page>
  `,
  styles: `
    form,
    fieldset,
    .given {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    form {
      max-width: 44rem;
    }
    fieldset:not(:has([value='given-and-valid']:checked)) .given {
      display: none;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s2);
    }
    label:not(.check) {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--s1);
    }
    input[type='date'] {
      width: auto;
    }
    p,
    h2 {
      margin: 0;
    }
    h2 {
      font-size: var(--body);
    }
  `,
})
export class PeopleComponent {
  protected readonly store = new PeopleStore(inject(API));
  protected readonly numbers = numbers;
  protected readonly mayManage: boolean;
  private readonly firstField = viewChild<ElementRef<HTMLInputElement>>('first');
  readonly #year = new Date().getFullYear();
  readonly #router = inject(Router);
  readonly #host: HTMLElement = inject(ElementRef).nativeElement;
  readonly #injector = inject(Injector);

  constructor() {
    const session = inject(SESSION).state();
    this.mayManage = session.kind === 'signed-in' && session.session.permissions.includes('people.manage');
    void this.store.load();
    const first = computed(() => this.firstField()?.nativeElement);
    effect(() => first()?.focus());
  }

  protected said(role: { role: string; start: string; end: string | null }): string {
    return roleSaid(role, this.#year);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const code = await this.store.add(Object.fromEntries(new FormData(event.target as HTMLFormElement)) as Fields);
    if (code !== undefined) await this.#router.navigate(['/person'], { queryParams: { code } });
  }

  protected cancel(): void {
    this.store.open(false);
    focusAfterRender(this.#host, '[data-opener="add"]', this.#injector);
  }
}
