import { Component, computed, inject, input, signal } from '@angular/core';
import type { Session } from './api.ts';
import { finalWords } from './final-year-words.ts';
import { SESSION } from './services.ts';

const reread = signal<{ session: Session; through: string | null } | undefined>(undefined);

export function noteFinalThrough(session: Session, through: string | null): void {
  reread.set({ session, through });
}

@Component({
  selector: 'app-final-year',
  template: `
    @if (words()) {
      <p role="status">{{ words() }}</p>
    }
  `,
})
export class FinalYearComponent {
  readonly date = input.required<string>();
  readonly #session = inject(SESSION);
  protected readonly words = computed(() => {
    const now = this.#session.state();
    if (now.kind !== 'signed-in') return '';
    const later = reread();
    return finalWords(this.date(), later?.session === now.session ? later.through : now.session.finalThrough);
  });
}
