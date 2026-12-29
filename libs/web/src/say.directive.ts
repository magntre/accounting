import { type AfterContentChecked, Directive, ElementRef, inject } from '@angular/core';
import { ANNOUNCER } from './announcer.ts';

@Directive({ selector: '[appSay]' })
export class SayDirective implements AfterContentChecked {
  readonly #element = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #announcer = inject(ANNOUNCER);
  #said = '';

  ngAfterContentChecked(): void {
    const words = this.#element.nativeElement.textContent ?? '';
    if (words === this.#said) return;
    this.#said = words;
    this.#announcer.say(words);
  }
}
