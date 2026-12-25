export function focusHeading(): void {
  document.querySelector<HTMLElement>('main h1')?.focus();
}
