import { signal } from '@angular/core';
import { routes, type BusinessName } from '../../../../../libs/api/src/routes.ts';
import type { Api, ApiError } from '../api.ts';
import { failure } from '../books/books-api.ts';

export type NameSave = { readonly kind: 'idle' | 'saving' | 'saved' } | { readonly kind: 'failed'; readonly words: string };

const rule = 'The name is 1 to 100 characters.';

export function nameProblem(error: ApiError): string {
  if (error.details[0]?.code === 'name') return rule;
  if (error.status === 403) return 'You are not allowed to change the name.';
  if (error.retryable) return 'We could not tell whether it was saved. Press Save again: saving the same twice does no harm.';
  return `It was not saved.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export class BusinessNameStore {
  readonly #api: Api;
  readonly #stored: () => string;
  readonly #renamed: (name: string) => void;
  readonly #typed = signal<string | null>(null);
  readonly #save = signal<NameSave>({ kind: 'idle' });
  readonly saving = this.#save.asReadonly();

  constructor(api: Api, stored: () => string, renamed: (name: string) => void) {
    this.#api = api;
    this.#stored = stored;
    this.#renamed = renamed;
  }

  text(): string {
    return this.#typed() ?? this.#stored();
  }

  write(text: string): void {
    this.#typed.set(text);
    if (this.#save().kind !== 'saving') this.#save.set({ kind: 'idle' });
  }

  changed(): boolean {
    return this.text().trim() !== this.#stored();
  }

  async save(): Promise<void> {
    if (this.#save().kind === 'saving') return;
    const name = this.text().trim();
    if (!name) return this.#save.set({ kind: 'failed', words: rule });
    this.#save.set({ kind: 'saving' });
    try {
      const stored = (await this.#api.post(`/${routes.businessName}`, { name })) as BusinessName;
      this.#renamed(stored.name);
      this.#typed.set(null);
      this.#save.set({ kind: 'saved' });
    } catch (error) {
      this.#save.set({ kind: 'failed', words: nameProblem(failure(error)) });
    }
  }
}
