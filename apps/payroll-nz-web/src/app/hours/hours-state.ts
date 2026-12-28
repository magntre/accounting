import type { Api } from '../api.ts';
import { DaysStore, type DaysState } from '../days-state.ts';
import { unreadHours } from '../days.ts';
import { entryOf, type Week } from './hours.ts';

export type Picked = { readonly employmentId: string; readonly date: string };

export type HoursState = DaysState<Week, Picked>;

export function editing(state: HoursState) {
  if (state.kind !== 'ready') return undefined;
  const row = state.view.rows.find(({ employmentId }) => employmentId === state.picked?.employmentId);
  const cell = row?.cells.find(({ date }) => date === state.picked?.date);
  return row && cell?.mayEnter ? { row, cell } : undefined;
}

export class HoursStore extends DaysStore<Week, Picked> {
  protected readonly what = 'hours';
  readonly #api: Api;

  constructor(api: Api) {
    super();
    this.#api = api;
  }

  async save(ordinary: string, overtime: string): Promise<void> {
    const at = editing(this.state());
    if (!at) return;
    const entry = entryOf(at.row.employmentId, at.cell, ordinary, overtime);
    if (!entry) this.refuse(unreadHours(ordinary, overtime));
    else await this.send(() => this.#api.enterHours(entry));
  }

  protected read(day: string | undefined) {
    return this.#api.hours(day);
  }

  protected agree(ids: readonly string[]) {
    return this.#api.approveHours(ids);
  }
}
