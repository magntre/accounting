import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../../libs/web/src/notice.component.ts';

@Component({
  selector: 'app-widget-frame',
  imports: [NoticeComponent, RouterLink],
  template: `
    <div class="first">
      <h2 [id]="key() + '-heading'">{{ heading() }}</h2>
      @if (link(); as to) {
        <a [routerLink]="to.path">{{ to.label }}</a>
      }
    </div>
    @if (loading()) {
      <p role="status">Loading…</p>
    } @else if (failed()) {
      <app-notice wrong>We could not read {{ what() }}.</app-notice>
      <button type="button" (click)="again.emit()">Try again</button>
    } @else {
      <ng-content />
    }
  `,
  host: { class: 'sheet', role: 'region', '[attr.aria-labelledby]': "key() + '-heading'" },
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .first {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: baseline;
      gap: var(--s3);
      margin-bottom: var(--s2);
    }
    h2 {
      margin: 0;
      font-size: var(--body);
    }
  `,
})
export class WidgetFrameComponent {
  readonly key = input.required<string>();
  readonly heading = input.required<string>();
  readonly link = input<{ readonly path: string; readonly label: string }>();
  readonly what = input.required<string>();
  readonly loading = input(false);
  readonly failed = input(false);
  readonly again = output();
}
