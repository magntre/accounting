import { Component, computed, inject, type OnInit } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { AddExchangeComponent } from '../books/add-exchange.component.ts';
import { pointsToExchange } from '../missing-role-texts.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { mayApproveInvoices } from './draft-view.ts';
import { InvoiceApproveStore } from './invoice-approve-state.ts';
import { PreviewComponent } from './preview.component.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-invoice-approve',
  imports: [FinalYearComponent, AddExchangeComponent, ChartLinkComponent, NoticeComponent, PageComponent, PreviewComponent, RouterLink],
  template: `
    @let now = store.draft();
    <app-page heading="Approve invoice">
      <a back [routerLink]="['/sales/invoices/drafts', id]"><span aria-hidden="true">‹</span> Draft</a>
      <p say class="muted">Approving gives the invoice its number and puts it in the books.</p>
      @if (!may()) {
        <app-notice wrong>You are not allowed to approve invoices.</app-notice>
      } @else if (now.kind === 'loading') {
        <p class="muted" role="status">Loading…</p>
      } @else if (now.kind === 'gone') {
        <app-notice>This is no longer a draft: it was approved or discarded. <a routerLink="/sales/invoices" [queryParams]="{ show: 'all' }">All invoices</a></app-notice>
      } @else if (now.kind === 'failed') {
        <app-notice wrong>We could not load the draft. Reference: {{ now.reference }}</app-notice>
        <button type="button" (click)="store.load()">Try again</button>
      } @else {
        <app-notice>This invoice cannot be printed here yet. Do not approve one you still have to send to your customer.</app-notice>
        @if (store.plan(); as plan) {
          <app-final-year [date]="plan.moved?.bookedOn ?? plan.date" />
          <p>It gets the next free number, at present <strong>{{ plan.number }}</strong>.</p>
          @if (plan.moved; as late) {
            <app-notice>
              @for (words of movedWords(late, plan.date); track $index) {
                <span>{{ words }}</span>
              }
            </app-notice>
          }
        }
        <app-preview [selling]="true" [preview]="store.preview()" [currency]="now.draft.currency" [refused]="!!store.refusal()" (again)="store.again()" (stale)="store.load()" />
        @if (store.refusal(); as refusal) {
          @if (refusal.changed) {
            <app-notice wrong>This draft has changed since you opened it. Nothing was booked.</app-notice>
            <button type="button" (click)="store.load()">Look again</button>
          }
          @if (refusal.said.length) {
            <app-notice wrong>
              @for (sentence of refusal.said; track sentence) {
                <span>{{ sentence }}</span>
              }
              <app-chart-link [said]="refusal.said" />
            </app-notice>
            @if (needsExchange(refusal.said)) {
              <app-add-exchange (added)="store.load()" />
            }
          }
        }
        @if (store.asked()) {
          <form aria-label="Customer's address or email" novalidate (submit)="look($event)">
            <div class="fields">
              <label>Customer’s email <input name="email" inputmode="email" maxlength="254" autocomplete="off" [value]="store.email()" (input)="typed('email', $event)" /></label>
              <label>Or their address <textarea name="address" rows="3" autocomplete="off" [value]="store.address()" (input)="typed('address', $event)"></textarea></label>
            </div>
            <button type="submit">Continue</button>
          </form>
          @if (store.plan(); as plan) {
            @if (store.buyer()) {
              <p>{{ keptWords(plan.contact) }}</p>
            }
          }
        }
        <div class="bar">
          <button type="button" class="go" [disabled]="store.sending() || !store.plan()" (click)="approve()">{{ label() }}</button>
          <a [routerLink]="['/sales/invoices/drafts', id]">Change it</a>
        </div>
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0 0 var(--s3);
    }
    app-notice span {
      display: block;
    }
    form {
      display: grid;
      gap: var(--s3);
      justify-items: start;
      margin-bottom: var(--s3);
    }
    form .fields {
      display: grid;
      gap: var(--s3);
      width: min(100%, 30rem);
    }
    app-notice,
    app-preview {
      margin-bottom: var(--s3);
    }
  `,
})
export class InvoiceApproveComponent implements OnInit {
  protected readonly needsExchange = pointsToExchange;
  readonly #session = inject(SESSION);
  readonly #router = inject(Router);
  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id')!;
  protected readonly movedWords = movedWords;

  protected readonly store = new InvoiceApproveStore(inject(API), this.id, (date) => {
    const now = this.#session.state();
    const year = now.kind === 'signed-in' ? Number(today(now.session.timeZone).slice(0, 4)) : 0;
    return date === null ? '' : formatDay(date, year);
  });

  protected readonly may = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && mayApproveInvoices(now.session.permissions);
  });

  protected readonly label = computed(() => {
    const moved = this.store.plan()?.moved;
    return moved ? `Approve, booked on ${movedDay(moved.bookedOn)}` : 'Approve';
  });

  protected keptWords({ id, name }: { id: string | null; name: string }): string {
    return id === null ? `Approving adds ${name} to Contacts with this.` : `Approving saves this on ${name} under Contacts, which has no address or email yet.`;
  }

  protected typed(field: 'email' | 'address', event: Event): void {
    const { value } = event.target as HTMLInputElement | HTMLTextAreaElement;
    if (field === 'email') this.store.typeEmail(value);
    else this.store.typeAddress(value);
  }

  protected look(event: Event): void {
    event.preventDefault();
    void this.store.again();
  }

  ngOnInit(): void {
    if (this.may()) void this.store.load();
  }

  protected async approve(): Promise<void> {
    const id = await this.store.approve();
    if (id) await this.#router.navigate(['/sales/invoices', id]);
  }
}
