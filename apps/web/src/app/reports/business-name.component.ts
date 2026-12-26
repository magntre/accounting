import { Component, computed, inject } from '@angular/core';
import { SESSION } from '../services.ts';

@Component({
  selector: 'app-business-name',
  host: { class: 'print-only' },
  template: `
    @if (name(); as name) {
      <p>{{ name }}</p>
    }
  `,
})
export class BusinessNameComponent {
  readonly #session = inject(SESSION);
  protected readonly name = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session.businessName : null;
  });
}
