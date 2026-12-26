import { afterNextRender, type Injector } from '@angular/core';

export function focusAfterRender(host: HTMLElement, selector: string, injector: Injector): void {
  afterNextRender(() => host.querySelector<HTMLElement>(selector)?.focus(), { injector });
}

export function focusHeading(): void {
  document.querySelector<HTMLElement>('main h1')?.focus();
}
