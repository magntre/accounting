import { Component, computed, inject, input } from '@angular/core';
import { finalWords } from './final-year-words.ts';
import { SESSION } from './services.ts';
import { SayDirective } from '../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-final-year',
  imports: [SayDirective],
  template: `
    @if (words()) {
      <p appSay>{{ words() }}</p>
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
