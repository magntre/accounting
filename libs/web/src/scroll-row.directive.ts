import { afterEveryRender, Directive, ElementRef, inject } from '@angular/core';
import { faded, shownAt, type Row } from './scroll-row.ts';

const edge = 40;

@Directive({
  selector: '[appScrollRow]',
  host: {
    '(scroll)': 'fade()',
    '(focusin)': 'show($event.target)',
    '(window:resize)': 'settle()',
  },
})
export class ScrollRowDirective {
  readonly #row = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  #settled = '';

  constructor() {
    afterEveryRender(() => this.settle());
    void document.fonts.ready.then(() => this.settle());
  }

  protected settle(): void {
    const current = this.#row.querySelector<HTMLElement>('.current, .marked');
    const now = `${current?.offsetLeft}/${current?.offsetWidth}/${this.#row.clientWidth}/${this.#row.scrollWidth}`;
    if (now === this.#settled) return;
    this.#settled = now;
    if (current) this.show(current);
    this.fade();
  }

  protected show(item: EventTarget | HTMLElement | null): void {
    const { offsetLeft, offsetWidth } = item as HTMLElement;
    this.#row.scrollLeft = shownAt(this.#measured(), offsetLeft, offsetWidth, edge);
  }

  protected fade(): void {
    const [before, after] = faded(this.#measured(), edge);
    this.#row.style.setProperty('--before', `${before}px`);
    this.#row.style.setProperty('--after', `${after}px`);
  }

  #measured(): Row {
    return { at: this.#row.scrollLeft, width: this.#row.clientWidth, total: this.#row.scrollWidth };
  }
}
