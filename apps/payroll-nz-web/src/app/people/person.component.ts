import { Component, computed, effect, ElementRef, inject, Injector, input, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API } from '../services.ts';
import { NumberFieldsComponent } from './number-fields.component.ts';
import { PersonStore, type Form } from './people-state.ts';
import { fromFile, missingSaid, numbers, bornSinceSaid, oldestFirst, paidAfterSaid, roleSaid, touchedSaid, type Fields, type Person, type Role, type TouchedRun } from './people.ts';

@Component({
  selector: 'app-person',
  imports: [NoticeComponent, NumberFieldsComponent, PageComponent, RouterLink],
  template: `
    @let now = store.state();
    <app-page [heading]="now.kind === 'ready' ? now.view.name : 'Person'">
      <p><a routerLink="/people">All people</a></p>
      @if (now.kind === 'failed') {
        <app-notice wrong>
          This person could not be loaded.
          @if (now.reference) {
            Reference: {{ now.reference }}
          }
        </app-notice>
        <button type="button" (click)="store.reload()">Try again</button>
      } @else if (now.kind === 'ready') {
        @let person = now.view;
        @if (person.missing.length) {
          <app-notice>
            Still missing before they can be paid: {{ missing(person).join(', ') }}.
            @if (fromFile(person)) {
              The declaration and the terms are added by CSV import for now.
            }
          </app-notice>
        }
        <dl>
          <dt>Code</dt>
          <dd>{{ person.code }}</dd>
          <dt>Date of birth</dt>
          <dd>{{ day(person.born) }}</dd>
          @for (number of numbers; track number.key) {
            <dt>{{ number.label }}</dt>
            <dd>
              @if (person[number.key].state === 'not-given') {
                Not given
              } @else {
                Ends {{ person[number.key].lastDigits }}, kept at {{ person[number.key].reference }}
              }
            </dd>
          }
        </dl>
        @if (now.form !== 'details') {
          <p><button type="button" data-opener="details" (click)="store.open('details')">Change name, date of birth or numbers</button></p>
        } @else {
          <form (submit)="change($event)">
            <h2>Change their details</h2>
            <label>
              Name
              <input #first name="name" autocomplete="off" maxlength="100" [value]="person.name" />
            </label>
            <label>
              Date of birth
              <input name="born" type="date" [value]="person.born" />
            </label>
            <app-number-fields [person]="person" />
            @if (now.problem) {
              <app-notice wrong>{{ now.problem }}</app-notice>
            }
            @if (now.confirm; as confirm) {
              <app-notice>The new date of birth gives a different age for a pay check in these approved pay runs:</app-notice>
              <ul>
                @for (run of confirm.runs; track run.run) {
                  <li>{{ touched(run) }}</li>
                }
              </ul>
              <p>After saving, calculate a correction of each.{{ olderFirst(confirm.runs) }}</p>
              <p class="actions">
                <button class="go" type="button" [disabled]="now.busy" (click)="store.confirmBorn()">Save the new date of birth</button>
                <button type="button" (click)="cancel('details')">Cancel</button>
              </p>
            } @else {
              <p class="actions">
                <button class="go" type="submit" [disabled]="now.busy">Save</button>
                <button type="button" (click)="cancel('details')">Cancel</button>
              </p>
            }
          </form>
        }
        @for (covered of sinceBirth(person); track covered.run) {
          <app-notice>{{ covered.said }} <a routerLink="/pay-run" [queryParams]="{ id: covered.run }">{{ covered.open }}</a></app-notice>
        }
        <h2>Roles</h2>
        @for (role of person.employments; track role.role + role.start; let at = $index) {
          <p>{{ said(role) }}</p>
          @for (covered of afterLastDay(role); track covered.said) {
            @if (covered.lasting) {
              <p>{{ covered.said }} <a routerLink="/pay-run" [queryParams]="{ id: covered.run }">{{ covered.open }}</a></p>
            } @else {
              <app-notice>{{ covered.said }} <a routerLink="/pay-run" [queryParams]="{ id: covered.run }">{{ covered.open }}</a></app-notice>
            }
          }
          @if (now.form !== end(at)) {
            <p>
              <button type="button" [attr.data-opener]="end(at)" (click)="store.open(end(at))">
                {{ role.end ? 'Correct the last day' : 'Record the last day' }}
              </button>
            </p>
          } @else {
            <form (submit)="saveEnd($event, role)">
              <label>
                Last day
                <input #first name="end" type="date" [value]="role.end ?? ''" />
              </label>
              <label>
                Why they left
                <input name="endReason" autocomplete="off" maxlength="200" [value]="role.endReason ?? ''" />
              </label>
              @if (now.problem) {
                <app-notice wrong>{{ now.problem }}</app-notice>
              }
              <p class="actions">
                <button class="go" type="submit" [disabled]="now.busy">Save the last day</button>
                @if (role.end) {
                  <button type="button" [disabled]="now.busy" (click)="store.removeEnd(role)">They have not left: remove it</button>
                }
                <button type="button" (click)="cancel(end(at))">Cancel</button>
              </p>
            </form>
          }
        } @empty {
          <p class="muted">No role yet.</p>
        }
        @if (now.form !== 'role' && person.employments.length) {
          <p><button type="button" data-opener="role" (click)="store.open('role')">Add a role</button></p>
        } @else {
          <form (submit)="save($event)">
            <label>
              Role
              <input #first name="role" autocomplete="off" maxlength="100" />
            </label>
            <label>
              First day
              <input name="start" type="date" />
            </label>
            @if (now.problem && (now.form === 'role' || !now.form)) {
              <app-notice wrong>{{ now.problem }}</app-notice>
            }
            <p class="actions">
              <button class="go" type="submit" [disabled]="now.busy">Save the role</button>
              @if (person.employments.length) {
                <button type="button" (click)="cancel('role')">Cancel</button>
              }
            </p>
          </form>
        }
      } @else {
        <p class="muted" role="status">Loading…</p>
      }
    </app-page>
  `,
  styles: `
    form {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
      max-width: 44rem;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s2);
    }
    label {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--s1);
    }
    input[type='date'] {
      width: auto;
    }
    dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: var(--s1) var(--s4);
      margin: 0;
    }
    dt {
      color: var(--ink-2);
    }
    dd {
      margin: 0;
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
export class PersonComponent {
  readonly code = input('');
  protected readonly store = new PersonStore(inject(API));
  protected readonly numbers = numbers;
  private readonly firstField = viewChild<ElementRef<HTMLInputElement>>('first');
  readonly #year = new Date().getFullYear();
  readonly #host: HTMLElement = inject(ElementRef).nativeElement;
  readonly #injector = inject(Injector);

  constructor() {
    effect(() => {
      const code = this.code();
      untracked(() => void this.store.show(code));
    });
    const first = computed(() => this.firstField()?.nativeElement);
    effect(() => first()?.focus());
  }

  protected missing({ missing }: Person) {
    return missingSaid(missing);
  }

  protected fromFile({ missing }: Person) {
    return fromFile(missing);
  }

  protected said(role: Person['employments'][number]): string {
    return roleSaid(role, this.#year);
  }

  protected sinceBirth(person: Person) {
    return bornSinceSaid(person, this.#year);
  }

  protected touched(run: TouchedRun): string {
    return touchedSaid(run, this.#year);
  }

  protected olderFirst(runs: readonly TouchedRun[]): string {
    return oldestFirst(runs);
  }

  protected afterLastDay(role: Role) {
    return paidAfterSaid(role, this.#year);
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }

  protected end(at: number): Form {
    return `end${at}`;
  }

  protected async save(event: Event): Promise<void> {
    await this.store.addRole(this.typed(event));
  }

  protected async change(event: Event): Promise<void> {
    await this.store.change(this.typed(event));
  }

  protected async saveEnd(event: Event, role: Role): Promise<void> {
    await this.store.recordEnd(role, this.typed(event));
  }

  protected cancel(opener: Form): void {
    this.store.open('');
    focusAfterRender(this.#host, `[data-opener="${opener}"]`, this.#injector);
  }

  private typed(event: Event): Fields {
    event.preventDefault();
    return Object.fromEntries(new FormData(event.target as HTMLFormElement)) as Fields;
  }
}
