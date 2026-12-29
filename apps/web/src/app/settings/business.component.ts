import { Component, computed, inject } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';
import { API, SESSION } from '../services.ts';
import { BalanceDateComponent } from './balance-date.component.ts';
import { BusinessNameStore } from './business-state.ts';

@Component({
  selector: 'app-business',
  imports: [BalanceDateComponent, NoticeComponent, PageComponent, SayDirective],
  host: { '(window:beforeunload)': 'unload($event)' },
  template: `
    @let saving = store.saving();
    <app-page heading="Your business">
      <p class="muted">The name is shown at the top of every page and on printed reports.</p>
      <form aria-label="Name of your business" novalidate (submit)="$event.preventDefault(); store.save()">
        <label>Name <input #name name="name" maxlength="100" autocomplete="off" [readOnly]="saving.kind === 'saving'" [value]="store.text()" (input)="store.write(name.value)" /></label>
        @if (saving.kind === 'failed') {
          <app-notice wrong>{{ saving.words }}</app-notice>
        }
        @if (saving.kind === 'saved') {
          <p class="muted" appSay>Saved.</p>
        }
        <p><button class="go" type="submit" [disabled]="saving.kind === 'saving'">Save</button></p>
      </form>
      <app-balance-date />
      @if (set(); as set) {
        <h2>Set when the books were set up</h2>
        <dl>
          <dt>Country</dt>
          <dd>{{ set.country }}</dd>
          <dt>Home currency</dt>
          <dd>{{ set.currency }}</dd>
          <dt>Time zone</dt>
          <dd>{{ set.timeZone }}</dd>
        </dl>
        <p class="muted">These cannot be changed.</p>
      }
    </app-page>
  `,
  styles: `
    form,
    dl {
      max-width: 34rem;
    }
    label {
      display: grid;
      gap: var(--s1);
      margin-bottom: var(--s3);
    }
    dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: var(--s1) var(--s3);
      margin: 0 0 var(--s3);
    }
    h2,
    p {
      margin: 0 0 var(--s3);
    }
    dd {
      margin: 0;
    }
  `,
})
export class BusinessComponent {
  readonly #session = inject(SESSION);
  protected readonly set = computed(() => {
    const now = this.#session.state();
    if (now.kind !== 'signed-in') return null;
    const { country, currency, timeZone } = now.session;
    return { country: country && new Intl.DisplayNames(['en-NZ'], { type: 'region' }).of(country), currency, timeZone };
  });
  protected readonly store = new BusinessNameStore(
    inject(API),
    () => {
      const now = this.#session.state();
      return (now.kind === 'signed-in' && now.session.businessName) || '';
    },
    (businessName) => this.#session.amend({ businessName }),
  );

  mayLeave(): boolean {
    return !this.store.changed() || confirm('What you typed is not saved. Go on without it?');
  }

  protected unload(event: Event): void {
    if (this.store.changed()) event.preventDefault();
  }
}
