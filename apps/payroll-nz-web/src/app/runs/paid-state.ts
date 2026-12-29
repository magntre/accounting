import type { Api, ApiError } from '../api.ts';
import { ScreenStore } from '../screen-state.ts';
import { recordingOf, takingBack, type Fields, type ToRecord } from './paid.ts';
import { payProblem } from './runs.ts';

export class PaidStore extends ScreenStore<ToRecord, object> {
  readonly #api: Api;
  #run = '';

  constructor(api: Api) {
    super();
    this.#api = api;
  }

  open(run: string, employment: string): Promise<void> {
    this.#run = run;
    return this.load(employment);
  }

  async record(fields: Fields, rows: number, day: (date: string) => string): Promise<boolean> {
    const now = this.state();
    if (now.kind !== 'ready') return false;
    const recording = recordingOf(this.#run, now.view, fields, rows, day);
    if (typeof recording === 'string') {
      this.put({ problem: recording });
      return false;
    }
    return (await this.send(() => this.#api.recordElsewhere(recording), 'leave')) !== undefined;
  }

  changed(): void {
    this.put({ problem: '' });
  }

  async takeBack(): Promise<boolean> {
    const now = this.state();
    const asked = now.kind === 'ready' ? takingBack(this.#run, now.view) : undefined;
    return asked !== undefined && (await this.send(() => this.#api.recordElsewhere(asked), 'leave')) !== undefined;
  }

  protected read(employment: string | undefined) {
    return this.#api.paidElsewhere(this.#run, employment ?? '');
  }

  protected blank(): object {
    return {};
  }

  protected told(error: ApiError) {
    return { problem: payProblem(error).problem };
  }
}
