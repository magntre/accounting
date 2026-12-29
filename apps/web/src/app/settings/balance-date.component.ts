import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';
import { API } from '../services.ts';
import { frequencies } from '../tax/registration-texts.ts';
import { BalanceDateStore, balanceDays, lastChangeWords } from './balance-date-state.ts';

@Component({
  selector: 'app-balance-date',
  imports: [NoticeComponent, RouterLink, SayDirective],
  template: `
    <h2>Balance date</h2>
    <p class="muted">The day your financial year ends.</p>
    @if (store.failed()) {
      <app-notice wrong>{{ store.failed() }}</app-notice>
    }
    @if (store.choice(); as choice) {
      @let preview = store.preview();
      @if (choice.unapproved) {
        <p>This balance date was saved before Inland Revenue approved it.</p>
        <p><button type="button" [disabled]="store.saving()" (click)="store.recordApproval()">{{ choice.words.approved }}</button></p>
      }
      <form aria-label="Balance date" novalidate (submit)="$event.preventDefault(); save()">
        <label>Year ends on
          <select #month name="month" [disabled]="store.saving()" (change)="store.pick(+month.value)">
            @for (day of days; track day) {
              <option [value]="$index + 1" [selected]="store.month() === $index + 1">{{ day }}</option>
            }
          </select>
        </label>
        @if (!choice.first && store.month() !== choice.month) {
          <label>Last year end on the old date
            <select #lastEnd name="lastEnd" [disabled]="store.saving()" (change)="store.pick(store.month(), lastEnd.value)">
              @for (end of choice.ends; track end) {
                <option [value]="end" [selected]="store.lastEnd() === end">{{ shown(end) }}</option>
              }
            </select>
          </label>
        }
        @if (preview.kind === 'asks') {
          <app-notice>{{ preview.words }}</app-notice>
        }
        @if (preview.kind === 'refused') {
          <app-notice wrong>{{ preview.words }}</app-notice>
        }
        @if (store.joining()) {
          <label>How often you file GST from then
            <select #often name="filingMonths" [disabled]="store.saving()" (change)="store.pickFiling(+often.value)">
              <option value="0" [selected]="!store.filing()">Choose one</option>
              @for (each of frequencies; track each.months) {
                <option [value]="each.months" [selected]="'' + store.filing() === each.months">{{ each.label }}</option>
              }
            </select>
          </label>
        }
        @if (preview.kind === 'planned' && preview.words) {
          <p appSay>{{ preview.words }}</p>
          <p class="muted">{{ choice.words.joined }}</p>
        }
        @if (preview.kind === 'planned' && preview.gst?.length) {
          <div appSay>
            @for (line of preview.gst; track line) {
              <p>{{ line }}</p>
            }
          </div>
          <label class="check"><input #confirmed type="checkbox" name="confirmed" [checked]="store.confirmed()" (change)="store.confirm(confirmed.checked)" /> Inland Revenue has confirmed the new GST periods.</label>
        }
        @if (store.asksApproval() && preview.kind !== 'refused' && preview.kind !== 'asks') {
          <label class="check"><input #tick type="checkbox" name="approved" [checked]="store.approved()" (change)="store.approve(tick.checked)" /> {{ choice.words.approved }}</label>
          @if (choice.first && !store.approved()) {
            <p class="muted">{{ choice.words.ask }}</p>
          }
        }
        <p><button class="go" type="submit" [disabled]="!store.ready()">Change the balance date</button></p>
      </form>
      @if (choice.last) {
        <p class="muted">{{ changed(choice.last) }}</p>
        <p><button type="button" [disabled]="store.saving()" (click)="store.takeBack()">Take back the last change</button></p>
      }
      @if (store.refused()) {
        <app-notice wrong>{{ store.refused() }}</app-notice>
      }
      @if (store.registrationRefused()) {
        <p><a routerLink="/settings/gst">Open GST settings</a></p>
      }
      @if (store.saved()) {
        <p class="muted" appSay>Saved.</p>
      }
    }
  `,
  styles: `
    form {
      max-width: 34rem;
    }
    label:not(.check) {
      display: grid;
      gap: var(--s1);
      margin-bottom: var(--s3);
    }
    .check {
      margin-bottom: var(--s3);
    }
    app-notice {
      display: block;
      margin-bottom: var(--s3);
    }
    h2,
    p {
      margin: 0 0 var(--s3);
    }
  `,
})
export class BalanceDateComponent {
  protected readonly days = balanceDays;
  protected readonly frequencies = frequencies;
  protected readonly store = new BalanceDateStore(inject(API));
  protected readonly shown = (day: string) => formatDay(day, 0);
  protected readonly changed = lastChangeWords;

  constructor() {
    void this.store.load();
  }

  protected save(): void {
    void this.store.save();
  }
}
