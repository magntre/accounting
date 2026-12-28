import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import type { ContactDetail } from './contacts-api.ts';
import type { Problem, Typed } from './contact-state.ts';

@Component({
  selector: 'app-contact-form',
  imports: [NoticeComponent, RouterLink],
  template: `
    @let was = contact();
    @let wrong = problem();
    <form (submit)="send($event, { name: name.value, email: email.value, country: country.value, address: address.value, taxNumber: taxNumber.value })">
      <label>
        Name
        <input #name required maxlength="200" autocomplete="off" [value]="was?.name ?? ''" />
      </label>
      @if (was) {
        <p class="muted">Invoices and bills already made keep the name written on them, and stay with this contact.</p>
      }
      <label>
        Email
        <input #email type="email" maxlength="254" autocomplete="off" [value]="was?.email ?? ''" />
      </label>
      <label>
        Address
        <textarea #address rows="4" [value]="was?.addressLines?.join('\\n') ?? ''"></textarea>
      </label>
      <label>
        Country, two letters
        <input #country maxlength="2" autocomplete="off" [value]="was?.country ?? ''" />
      </label>
      <label>
        GST or tax number
        <input #taxNumber maxlength="30" autocomplete="off" [value]="was?.taxNumber ?? ''" />
      </label>
      @if (wrong) {
        <app-notice wrong>
          {{ wrong.words }}
          @if (wrong.other) {
            <a [routerLink]="['..', wrong.other]">Open it</a>
          }
          @if (wrong.requestId) {
            Reference: {{ wrong.requestId }}
          }
        </app-notice>
        @if (wrong.stale) {
          <p>What you typed is still here. Copy what you need, then load the contact again.</p>
          <p><button type="button" (click)="reload.emit()">Load the contact again</button></p>
        }
      }
      <div class="bar">
        <button type="submit" class="go" [disabled]="saving() || wrong?.stale">Save</button>
        <button type="button" [disabled]="saving()" (click)="cancel.emit()">Cancel</button>
      </div>
    </form>
  `,
  styles: `
    form {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      max-width: 24rem;
    }
    p {
      margin: 0;
    }
  `,
})
export class ContactFormComponent {
  readonly contact = input<ContactDetail | null>(null);
  readonly saving = input(false);
  readonly problem = input<(Problem & { readonly requestId: string }) | null>(null);
  readonly save = output<Typed>();
  readonly cancel = output<void>();
  readonly reload = output<void>();

  protected send(event: Event, typed: Typed): void {
    event.preventDefault();
    this.save.emit(typed);
  }
}
