import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { ApiError } from '../api.ts';
import { API } from '../services.ts';
import { notApproved, type NotApproved } from './approve-texts.ts';
import { approveDraft, approving, type BillDraft } from './drafts-api.ts';

@Component({
  selector: 'app-approve-draft',
  imports: [NoticeComponent, RouterLink],
  template: `
    <h2>Approve</h2>
    <p class="muted">Approving puts this bill in the books.</p>
    @if (taxed()) {
      <label>
        Tax invoice
        <select #invoice (change)="supply.set(invoice.value)">
          <option value="">Not said</option>
          <option value="held">Held</option>
          <option value="not_held">Not held</option>
        </select>
      </label>
    }
    @if (refusal(); as refusal) {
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
    @if (refusal()?.twice?.length) {
      <label class="why">
        Why this is not the same purchase
        <input #why maxlength="500" [value]="note()" (input)="note.set(why.value)" />
      </label>
      @if (unsaid()) {
        <app-notice wrong>Write why this is not the same purchase.</app-notice>
      }
      <button type="button" class="go" [disabled]="sending()" (click)="approve(true)">Approve anyway</button>
    } @else {
      <button type="button" class="go" [disabled]="sending()" (click)="approve(false)">Approve</button>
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
  readonly stale = output();
  readonly #api = inject(API);
  readonly #router = inject(Router);
  private readonly why = viewChild<ElementRef<HTMLInputElement>>('why');
  readonly #injector = inject(Injector);
  protected readonly supply = signal('');
  protected readonly note = signal('');
  protected readonly unsaid = signal(false);
  protected readonly sending = signal(false);
  protected readonly refusal = signal<NotApproved | null>(null);
  protected readonly taxed = computed(() => this.draft().lines.some((line) => line.taxCode !== null));

  protected async approve(anyway: boolean): Promise<void> {
    const note = this.note().trim();
    this.unsaid.set(anyway && !note);
    if (this.unsaid()) return;
    const asked = approving(this.draft().revision, this.supply(), anyway ? note : null);
    this.sending.set(true);
    try {
      const id = await approveDraft(this.#api, this.draft().id, asked);
      await this.#router.navigate(['/purchases/bills', id]);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) this.stale.emit();
      else this.#refused(notApproved(error));
    } finally {
      this.sending.set(false);
    }
  }

  #refused(refusal: NotApproved): void {
    this.refusal.set(refusal);
    if (!refusal.twice.length) return;
    afterNextRender(() => this.why()?.nativeElement.focus(), { injector: this.#injector });
  }
}
