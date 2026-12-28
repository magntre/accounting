import { afterNextRender, ElementRef, inject, Injector } from '@angular/core';

export type Typed = { changed(): boolean; addLine(): number; removeLine(key: number): void };

export class DraftForm {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #store: () => Typed;

  constructor(store: () => Typed) {
    this.#store = store;
  }

  mayLeave(): boolean {
    return !this.#store().changed() || confirm('What you typed is not saved. Go on without it?');
  }

  unload(event: Event): void {
    if (this.#store().changed()) event.preventDefault();
  }

  addLine(): void {
    const key = this.#store().addLine();
    this.focus(`[data-line="${key}"]`);
  }

  removeLine(key: number): void {
    this.#store().removeLine(key);
    this.focus('[data-add]');
  }

  focus(selector: string): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.#injector });
  }
}
