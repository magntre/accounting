import { Component, computed, effect, ElementRef, inject, input, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API } from '../services.ts';
import { PersonStore } from './people-state.ts';
import { fromFile, missingSaid, numbers, roleSaid, type Fields, type Person } from './people.ts';

@Component({
  selector: 'app-person',
  imports: [NoticeComponent, PageComponent, RouterLink],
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
        <h2>Roles</h2>
        @for (role of person.employments; track role.role + role.start) {
          <p>{{ said(role) }}</p>
        } @empty {
          <p class="muted">No role yet.</p>
        }
        @if (!now.adding && person.employments.length) {
          <p><button type="button" (click)="store.open(true)">Add a role</button></p>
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
            @if (now.problem) {
              <app-notice wrong>{{ now.problem }}</app-notice>
            }
            <p class="actions">
              <button class="go" type="submit" [disabled]="now.busy">Save the role</button>
              @if (person.employments.length) {
                <button type="button" (click)="store.open(false)">Cancel</button>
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

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    await this.store.addRole(Object.fromEntries(new FormData(event.target as HTMLFormElement)) as Fields);
  }
}
