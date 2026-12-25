import { booleanAttribute, Component, input } from '@angular/core';

@Component({
  selector: 'app-notice',
  host: { '[attr.role]': "wrong() ? 'alert' : 'status'", '[class.wrong]': 'wrong()' },
  template: '<ng-content />',
  styles: `
    :host {
      display: block;
      padding: var(--s2) var(--s3);
      border-left: var(--s1) solid var(--act);
      background: var(--act-pale);
    }
    :host(.wrong) {
      border-color: var(--late);
      background: var(--late-pale);
      color: var(--late);
    }
  `,
})
export class NoticeComponent {
  readonly wrong = input(false, { transform: booleanAttribute });
}
