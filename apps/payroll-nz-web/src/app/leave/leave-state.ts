import type { Api } from '../api.ts';
import { DaysStore, type DaysState } from '../days-state.ts';
import { entryOf, type Period, type Typed } from './leave.ts';

export type Picked = { readonly correcting: string | undefined };

export type LeaveState = DaysState<Period, Picked>;

export function editing(state: LeaveState) {
  if (state.kind !== 'ready' || !state.picked || !state.view.entry) return undefined;
  const { correcting } = state.picked;
  const listed = state.view.entries.find(({ id }) => id === correcting);
  if (correcting !== undefined && !listed?.mayCorrect) return undefined;
  return { form: state.view.entry, correcting: listed, last: state.view.to };
}

export class LeaveStore extends DaysStore<Period, Picked> {
  protected readonly what = 'leave';
  readonly #api: Api;

  constructor(api: Api) {
    super();
    this.#api = api;
  }

  async save(typed: Typed): Promise<void> {
    const at = editing(this.state());
    if (!at) return;
    const entry = entryOf(at.correcting, typed);
    if (typeof entry === 'string') this.refuse(entry);
    else await this.send(() => this.#api.enterLeave(entry));
  }

  protected read(day: string | undefined) {
    return this.#api.leave(day);
  }

  protected agree(ids: readonly string[]) {
    return this.#api.approveLeave(ids);
  }
}
