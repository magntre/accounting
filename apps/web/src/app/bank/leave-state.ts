import { signal } from '@angular/core';
import type { Api } from '../api.ts';
import { failure } from '../books/books-api.ts';
import { markLine } from './bank-api.ts';
import { leaveProblems } from './coding-texts.ts';

export interface LeaveState {
  readonly problems: readonly string[];
  readonly busy: boolean;
}

export type Marked = { readonly reason: string | null } | { readonly gone: string } | 'stays';

const moved: readonly string[] = ['coded', 'no_line'];

export class LeaveStore {
  readonly #api: Api;
  readonly #line: string;
  readonly #state = signal<LeaveState>({ problems: [], busy: false });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, line: string) {
    this.#api = api;
    this.#line = line;
  }

  async mark(entered: string | null): Promise<Marked> {
    if (this.#state().busy) return 'stays';
    const reason = entered === null ? null : entered.trim();
    if (reason === '') return this.#stays(['Say why the line is left out.']);
    this.#state.set({ problems: [], busy: true });
    try {
      await markLine(this.#api, this.#line, reason);
      return { reason };
    } catch (error) {
      const found = failure(error);
      const problems = leaveProblems(found, reason !== null);
      if (found.details.some(({ code }) => moved.includes(code))) return { gone: problems.join(' ') };
      return this.#stays(problems);
    }
  }

  #stays(problems: readonly string[]): 'stays' {
    this.#state.set({ problems, busy: false });
    return 'stays';
  }
}
