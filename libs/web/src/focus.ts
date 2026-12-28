import { afterNextRender, type Injector } from '@angular/core';

export function focusAfterRender(host: HTMLElement, selector: string, injector: Injector): void {
  afterNextRender(() => host.querySelector<HTMLElement>(selector)?.focus(), { injector });
}

export function focusHeading(): void {
  document.querySelector<HTMLElement>('main h1')?.focus();
}

export function focusAfterNavigation(pathChanged: boolean, injector: Injector): void {
  const before = document.activeElement;
  afterNextRender(
    () => {
      const now = document.activeElement;
      const lost = !now || now === document.body;
      const chosenByPage = now !== before && !!now?.closest('main');
      if (headingTakesFocus({ pathChanged, lost, chosenByPage })) focusHeading();
    },
    { injector },
  );
}

export function headingTakesFocus({ pathChanged, lost, chosenByPage }: { pathChanged: boolean; lost: boolean; chosenByPage: boolean }): boolean {
  return lost || (pathChanged && !chosenByPage);
}
