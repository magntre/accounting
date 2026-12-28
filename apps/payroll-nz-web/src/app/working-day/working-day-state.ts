import type { Api, ApiError } from '../api.ts';
import type { Period } from '../leave/leave.ts';
import { ScreenStore } from '../screen-state.ts';
import { answerOf, problemOf, type Asked, type Found, type Typed } from './working-day.ts';

export type WorkingDayView = {
  readonly employments: NonNullable<Period['entry']>['employments'];
  readonly found: (Found & Asked) | undefined;
};

export class WorkingDayStore extends ScreenStore<WorkingDayView, object> {
  readonly #api: Api;
  #asked: Asked | undefined;

  constructor(api: Api) {
    super();
    this.#api = api;
  }

  open(asked: Asked | undefined): Promise<void> {
    this.#asked = asked;
    return this.load(asked && `${asked.employmentId} ${asked.date}`);
  }

  async save(typed: Typed): Promise<void> {
    const now = this.state();
    if (now.kind !== 'ready' || !now.view.found) return;
    const { employmentId, date, answer } = now.view.found;
    const stated = answerOf({ employmentId, date }, answer?.id, typed, Boolean(now.view.found.partWorked));
    if (typeof stated === 'string') this.put({ problem: stated });
    else await this.send(() => this.#api.answerWorkingDay(stated));
  }

  protected async read(): Promise<WorkingDayView> {
    const asked = this.#asked;
    const [period, held] = await Promise.all([this.#api.leave(asked?.date), asked && this.#api.workingDay(asked)]);
    return { employments: period.entry?.employments ?? [], found: held && asked && { ...held, ...asked } };
  }

  protected blank(): object {
    return {};
  }

  protected told(error: ApiError) {
    return { problem: problemOf(error) };
  }
}
