import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { ApproveStore } from './approve-state.ts';
import type { BillDraft } from './drafts-api.ts';

@Component({
  selector: 'app-approve-draft',
  imports: [NoticeComponent, RouterLink],
  template: `
    <h2>Approve</h2>
    <p class="muted">Approving puts this bill in the books.</p>
    @if (taxed()) {
      <label>
        Tax invoice
        <select #invoice (change)="store.supply.set(invoice.value)">
          <option value="">Not said</option>
          <option value="held">Held</option>
          <option value="not_held">Not held</option>
        </select>
      </label>
    }
    @if (store.refusal(); as refusal) {
      @if (refusal.changed) {
        <app-notice wrong>This draft has changed since you opened it. Nothing was booked.</app-notice>
        <button type="button" (click)="stale.emit()">Look again</button>
      }
      @if (refusal.said.length) {
        <app-notice wrong>
          @for (sentence of refusal.said; track sentence) {
            <span>{{ sentence }}</span>
          }
        </app-notice>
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
    @if (store.refusal()?.twice?.length) {
      <label class="why">
        Why this is not the same purchase
        <input #why maxlength="500" [value]="store.note()" (input)="store.note.set(why.value)" />
      </label>
      @if (store.unsaid()) {
        <app-notice wrong>Write why this is not the same purchase.</app-notice>
      }
      <button type="button" class="go" [disabled]="store.sending()" (click)="approve(true)">Approve anyway</button>
    } @else {
      <button type="button" class="go" [disabled]="store.sending()" (click)="approve(false)">Approve</button>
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
export class ApproveDraftComponent {
  readonly draft = input.required<BillDraft>();
  readonly dated = input.required<string>();
  readonly stale = output();
  readonly #router = inject(Router);
  private readonly why = viewChild<ElementRef<HTMLInputElement>>('why');
  readonly #injector = inject(Injector);
  protected readonly store = new ApproveStore(inject(API));
  protected readonly taxed = computed(() => this.draft().lines.some((line) => line.taxCode !== null));

  protected async approve(anyway: boolean): Promise<void> {
    const asked = await this.store.approve(this.draft(), this.dated(), anyway);
    if (asked === 'gone') this.stale.emit();
    else if (asked !== 'here') await this.#router.navigate(['/purchases/bills', asked.bill]);
    else if (this.store.refusal()?.twice.length) afterNextRender(() => this.why()?.nativeElement.focus(), { injector: this.#injector });
  }
}
