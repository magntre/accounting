import { Component, computed, inject, input } from '@angular/core';
import { finalWords } from './final-year-words.ts';
import { SESSION } from './services.ts';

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
    return now.kind === 'signed-in' ? finalWords(this.date(), now.session.finalThrough) : '';
  });
}
