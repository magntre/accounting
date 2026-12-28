import { ChangeDetectorRef, inject, signal } from '@angular/core';
import { listPage, reaching } from './list-page.ts';

export function pagedList() {
  const changes = inject(ChangeDetectorRef);
  const shown = signal(listPage);
  const printing = signal(false);
  return {
    shown: shown.asReadonly(),
    printing: printing.asReadonly(),
    print(now: boolean): void {
      printing.set(now);
      changes.detectChanges();
    },
    more(): void {
      shown.update((count) => count + listPage);
    },
    reach(index: number): void {
      shown.update((count) => reaching(count, index));
    },
  };
}
