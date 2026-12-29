import { signal } from '@angular/core';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { lineCoding, type Coding } from './coding-api.ts';
import type { Made } from './entry-state.ts';

export interface Booked extends Omit<Made, 'state'> {
  readonly line: string;
  readonly account: string;
  readonly amount: string;
  readonly state: Coding['state'];
}

export function bookedAmount(minor: string, decimals: number): string {
  const amount = BigInt(minor);
  return formatFigure(String(amount < 0n ? -amount : amount), decimals);
}

export function bookedWord({ state }: Pick<Booked, 'state'>): 'Being booked' | 'Booked' | 'Not booked' {
  if (state === 'pending') return 'Being booked';
  return state === 'booked' ? 'Booked' : 'Not booked';
}

export class BookedStore {
  readonly #api: Api;
  readonly #last = signal<Booked | undefined>(undefined);
  readonly last = this.#last.asReadonly();

  constructor(api: Api) {
    this.#api = api;
  }

  made(booked: Booked): void {
    this.#last.set(booked);
  }

  forget(line: string): void {
    if (this.#last()?.line === line) this.#last.set(undefined);
  }

  async look(): Promise<void> {
    const before = this.#last();
    if (!before) return;
    let coding;
    try {
      coding = await lineCoding(this.#api, before.line);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (this.#last() === before) this.#last.set({ ...before });
      return;
    }
    if (this.#last() !== before) return;
    this.#last.set(coding && !coding.undo ? { ...before, state: coding.state } : undefined);
  }
}
