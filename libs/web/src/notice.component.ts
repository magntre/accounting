import { type AfterContentChecked, booleanAttribute, Component, ElementRef, inject, input } from '@angular/core';
import { ANNOUNCER } from './announcer.ts';

@Component({
  selector: 'app-notice',
  host: { '[attr.role]': "wrong() ? 'alert' : focused ? 'status' : null", '[class.wrong]': 'wrong()' },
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
export class NoticeComponent implements AfterContentChecked {
  readonly wrong = input(false, { transform: booleanAttribute });
  readonly #element = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #announcer = inject(ANNOUNCER);
  protected readonly focused = this.#element.nativeElement.hasAttribute('tabindex');
  #said = '';

  ngAfterContentChecked(): void {
    const words = this.wrong() || this.focused ? '' : (this.#element.nativeElement.textContent ?? '');
    if (words === this.#said) return;
    this.#said = words;
    this.#announcer.say(words);
  }
}
