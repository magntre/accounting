import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output, viewChild, type OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { journalSession } from '../journals/session.ts';
import { movedDay, movedWords } from '../moved-words.ts';
import { API } from '../services.ts';
import { rateToAdd } from './approve-texts.ts';
import { ApproveStore } from './approve-state.ts';
import type { BillDraft } from './drafts-api.ts';
import { PreviewComponent } from './preview.component.ts';
import { chargesGst } from './bill-draft.ts';
import { ChartLinkComponent } from '../chart-link.component.ts';
import { AddExchangeComponent } from '../books/add-exchange.component.ts';
import { pointsToExchange } from '../missing-role-texts.ts';
import { FinalYearComponent } from '../final-year.ts';

@Component({
  selector: 'app-approve-draft',
  imports: [FinalYearComponent, AddExchangeComponent, NoticeComponent, PreviewComponent, RouterLink, ChartLinkComponent],
  template: `
    <h2>Approve</h2>
    <p class="muted">Approving puts this bill in the books.</p>
    @if (taxed()) {
      <label>
        Tax invoice
        <select #invoice (change)="said(invoice.value)">
          <option value="">Not said</option>
          <option value="held">Held</option>
          <option value="not_held">Not held</option>
        </select>
      </label>
    }
    @if (store.moved(); as late) {
      <app-notice>
        @for (words of movedWords(late, dayOf()); track $index) {
          <span>{{ words }}</span>
        }
      </app-notice>
    }
    <app-final-year [date]="store.moved()?.bookedOn ?? dayOf() ?? ''" />
    <app-preview [preview]="store.preview()" [currency]="draft().currency" [refused]="!!store.refusal()" (again)="look()" (stale)="stale.emit()" />
    @if (store.refusal(); as refusal) {
      @if (changeable() && !refusal.changed) {
        <p><a routerLink="change">Change it</a></p>
      }
      @if (refusal.changed) {
        <app-notice wrong>This draft has changed since you opened it. Nothing was booked.</app-notice>
        <button type="button" (click)="stale.emit()">Look again</button>
      }
      @if (refusal.said.length) {
        <app-notice wrong>
          @for (sentence of refusal.said; track sentence) {
            <span>{{ sentence }}</span>
          }
          <app-chart-link [said]="refusal.said" />
        </app-notice>
        @if (needsExchange(refusal.said)) {
          <app-add-exchange (added)="look()" />
        }
      }
      @if (refusal.twice.length) {
        <app-notice wrong>
          Has this been entered already?
          @for (found of refusal.twice; track $index) {
            <span>
              {{ found.text }}
              @if (found.bill) {
                <a [routerLink]="['/purchases/bills', found.bill]">Open that bill</a>
              }
            </span>
          }
        </app-notice>
      }
    }
    @if (rateToAdd(); as wanted) {
      <p><a routerLink="/settings/rates" [queryParams]="wanted">Add the rate</a></p>
    }
    @if (store.refusal()?.twice?.length) {
      <label class="why">
        Why this is not the same purchase
        <input #why maxlength="500" [value]="store.note()" (input)="store.note.set(why.value)" />
      </label>
      @if (store.unsaid()) {
        <app-notice wrong>Write why this is not the same purchase.</app-notice>
      }
      <button type="button" class="go" [disabled]="store.sending() || store.blocked()" (click)="approve(true)">{{ store.moved() ? 'Approve anyway, booked on ' + movedDay(store.moved()!.bookedOn) : 'Approve anyway' }}</button>
    } @else {
      <button type="button" class="go" [disabled]="store.sending() || store.blocked()" (click)="approve(false)">{{ store.moved() ? 'Approve, booked on ' + movedDay(store.moved()!.bookedOn) : 'Approve' }}</button>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--s2);
      justify-items: start;
    }
    h2,
    p {
      margin: 0;
    }
    app-notice {
      justify-self: stretch;
    }
    span {
      display: block;
    }
    label {
      display: grid;
      gap: var(--s1);
    }
    .why {
      justify-self: stretch;
    }
  `,
})
export class ApproveDraftComponent implements OnInit {
  protected readonly needsExchange = pointsToExchange;
  readonly changeable = input(false);
  readonly draft = input.required<BillDraft>();
  readonly dated = input.required<string>();
  readonly stale = output();
  readonly #router = inject(Router);
  private readonly why = viewChild<ElementRef<HTMLInputElement>>('why');
  readonly #injector = inject(Injector);
  protected readonly store = new ApproveStore(inject(API));
  protected readonly movedWords = movedWords;
  protected readonly movedDay = movedDay;
  protected readonly dayOf = computed(() => {
    const shown = this.store.preview();
    return shown.kind === 'ready' ? shown.plan.date : undefined;
  });
  private readonly session = journalSession();
  protected readonly rateToAdd = computed(() => {
    const shown = this.store.preview();
    const unrated = !!this.store.refusal()?.unrated || (shown.kind === 'refused' && !!shown.unrated);
    return rateToAdd(unrated, this.draft(), this.session.may('rates.read'));
  });
  protected readonly taxed = computed(() => chargesGst(this.draft().lines));

  ngOnInit(): void {
    void this.look();
  }

  protected said(supply: string): void {
    this.store.chose(supply);
    void this.look();
  }

  protected async look(): Promise<void> {
    if ((await this.store.look(this.draft(), this.dated())) === 'gone') this.stale.emit();
  }

  protected async approve(anyway: boolean): Promise<void> {
    const asked = await this.store.approve(this.draft(), this.dated(), anyway);
    if (asked === 'gone') this.stale.emit();
    else if (asked !== 'here') await this.#router.navigate(['/purchases/bills', asked.bill]);
    else if (this.store.refusal()?.twice.length) afterNextRender(() => this.why()?.nativeElement.focus(), { injector: this.#injector });
  }
}
