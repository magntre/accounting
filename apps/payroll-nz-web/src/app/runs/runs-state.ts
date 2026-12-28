import type { Api, ApiError } from '../api.ts';
import { ScreenStore, type Screen } from '../screen-state.ts';
import { calculationOf, again, payProblem, type Calculation, type Run, type Runs } from './runs.ts';

type Held = { readonly reasons: readonly string[] };

export type PayState<View> = Screen<View, Held>;

abstract class PayStore<View> extends ScreenStore<View, Held> {
  protected blank(): Held {
    return { reasons: [] };
  }

  protected told(error: ApiError): Held & { readonly problem: string } {
    return payProblem(error);
  }
}

export class RunsStore extends PayStore<Runs> {
  readonly #api: Api;

  constructor(api: Api) {
    super();
    this.#api = api;
  }

  async calculate(typed: Calculation): Promise<string | undefined> {
    const asked = calculationOf(typed);
    if (typeof asked !== 'string') return (await this.send(() => this.#api.calculate(asked)))?.made;
    this.put({ problem: asked, reasons: [] });
    return undefined;
  }

  protected read(before: string | undefined) {
    return this.#api.runs(before);
  }
}

export class RunStore extends PayStore<Run> {
  readonly #api: Api;

  constructor(api: Api) {
    super();
    this.#api = api;
  }

  async approve(): Promise<void> {
    const now = this.state();
    if (now.kind === 'ready') await this.send(() => this.#api.approveRun(now.view.run.id));
  }

  async throwAway(): Promise<boolean> {
    const now = this.state();
    if (now.kind !== 'ready') return false;
    return (await this.send(() => this.#api.throwAwayRun(now.view.run.id), 'leave')) !== undefined;
  }

  async calculateAgain(): Promise<string | undefined> {
    const now = this.state();
    if (now.kind !== 'ready') return undefined;
    return (await this.send(() => this.#api.calculate(again(now.view.run)), 'leave'))?.made;
  }

  protected read(id: string | undefined) {
    return this.#api.run(id ?? '');
  }
}
