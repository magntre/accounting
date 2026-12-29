export interface Sender {
  readonly isConnected: boolean;
  readonly disabled: boolean;
  focus(): void;
}

export class FocusReturn {
  #focused: unknown;
  #waiting: Sender | undefined;

  focused(element: unknown): void {
    if (element === this.#focused) return;
    this.#focused = element;
    this.#waiting = undefined;
  }

  disabled(button: Sender): void {
    if (button === this.#focused) this.#waiting = button;
  }

  enabled(button: Sender, fellToBody: boolean): void {
    if (button !== this.#waiting || button.disabled) return;
    this.#waiting = undefined;
    if (button.isConnected && fellToBody) button.focus();
  }
}

export function returnFocusToButtons(page: Document): () => void {
  const held = new FocusReturn();
  const moved = (event: Event) => {
    const target = event.target as Element;
    held.focused(target.closest('button') ?? target);
  };
  const changes = new MutationObserver((records) => {
    for (const { target } of records) {
      if (!(target instanceof HTMLButtonElement)) continue;
      if (target.disabled) held.disabled(target);
      else setTimeout(() => held.enabled(target, !page.activeElement || page.activeElement === page.body));
    }
  });
  page.addEventListener('focusin', moved, true);
  page.addEventListener('pointerdown', moved, true);
  changes.observe(page.body, { subtree: true, attributes: true, attributeFilter: ['disabled'] });
  return () => {
    changes.disconnect();
    page.removeEventListener('focusin', moved, true);
    page.removeEventListener('pointerdown', moved, true);
  };
}
