import { Component, inject } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { journalSession } from '../journals/session.ts';
import { API } from '../services.ts';
import { InvoiceSettingsStore } from './invoice-settings-state.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-invoice-settings',
  imports: [NoticeComponent, PageComponent, SayDirective],
  host: { '(window:beforeunload)': 'unload($event)' },
  template: `
    @let now = store.shown();
    @let saving = store.saving();
    <app-page heading="Your invoices">
      <p say class="muted">What your invoices say about your business, and how they are numbered. Your GST number and the bank account to be paid into come later: there is nowhere to write them yet. An invoice cannot be printed here yet.</p>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          <app-notice wrong>We could not read the settings.</app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          <form aria-label="Your invoices" novalidate (submit)="$event.preventDefault(); store.save()">
            <fieldset [disabled]="!session.may('sales.invoices.settings.update') || saving.kind === 'saving'">
              <label>Postal address, up to 6 lines <textarea #address name="address" rows="4" [value]="now.text.address" (input)="store.write({ address: address.value })"></textarea></label>
              <label>Email <input #email name="email" type="email" maxlength="254" autocomplete="off" [value]="now.text.email" (input)="store.write({ email: email.value })" /></label>
              <label>Phone <input #phone name="phone" type="tel" maxlength="50" autocomplete="off" [value]="now.text.phone" (input)="store.write({ phone: phone.value })" /></label>
              <label>Website <input #website name="website" maxlength="200" autocomplete="off" [value]="now.text.website" (input)="store.write({ website: website.value })" /></label>
              <label>Start of each invoice number <input #prefix name="prefix" maxlength="20" autocomplete="off" [value]="now.text.prefix" (input)="store.write({ prefix: prefix.value })" /></label>
              <p class="muted">With INV- the numbers are INV-0001, INV-0002 and so on. A change applies to invoices approved from now, and the count goes on. If another system of yours already numbers invoices with INV-, choose something else here.</p>
              <label>Days until an invoice is due <input #days name="dueDays" inputmode="numeric" maxlength="3" autocomplete="off" [value]="now.text.dueDays" (input)="store.write({ dueDays: days.value })" /></label>
              <p class="muted">A new invoice starts with this due date. You can change it on each one.</p>
            </fieldset>
            @if (saving.kind === 'failed') {
              <app-notice wrong>{{ saving.words }}</app-notice>
            }
            @if (saving.kind === 'saved') {
              <p class="muted" appSay>Saved.</p>
            }
            @if (session.may('sales.invoices.settings.update')) {
              <p><button class="go" type="submit" [disabled]="saving.kind === 'saving'">Save</button></p>
            }
          </form>
        }
      }
    </app-page>
  `,
  styles: `
    form {
      max-width: 34rem;
    }
    fieldset {
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0;
    }
    label {
      display: grid;
      gap: var(--s1);
      margin-bottom: var(--s3);
    }
    p {
      margin: 0 0 var(--s3);
    }
  `,
})
export class InvoiceSettingsComponent {
  protected readonly session = journalSession();
  protected readonly store = new InvoiceSettingsStore(inject(API));

  constructor() {
    void this.store.load();
  }

  mayLeave(): boolean {
    return !this.store.changed() || confirm('What you typed is not saved. Go on without it?');
  }

  protected unload(event: Event): void {
    if (this.store.changed()) event.preventDefault();
  }
}
