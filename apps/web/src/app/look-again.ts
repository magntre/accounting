import { computed, effect, signal, untracked, type Signal, type WritableSignal } from '@angular/core';

const lookAgainAfter = [1000, 2000, 4000, 8000, 16000];

export const gaveUp = (looked: number): boolean => looked >= lookAgainAfter.length;

export function lookAgain(waiting: () => boolean | undefined, reload: () => void, looked: WritableSignal<number> = signal(0)): Signal<boolean> {
  effect((onCleanup) => {
    const still = waiting();
    if (still === false) looked.set(0);
    if (!still) return;
    const after = lookAgainAfter[untracked(looked)];
    if (after === undefined) return;
    const timer = setTimeout(() => {
      looked.update((times) => times + 1);
      reload();
    }, after);
    onCleanup(() => clearTimeout(timer));
  });
  return computed(() => gaveUp(looked()));
}
