import type { Api, ApiError } from '../api.ts';
import { ScreenStore, type Screen } from '../screen-state.ts';
import { answeredSo, calculationOf, again, carried, leaveOutOf, payProblem, type Elsewhere, type Calculation, type Cannot, type Ticked, type MarkKind, type OverpaymentAnswer, type Run, type Runs } from './runs.ts';

type Held = { readonly reasons: readonly string[]; readonly cannot: readonly Cannot[] };

export type PayState<View> = Screen<View, Held>;

abstract class PayStore<View> extends ScreenStore<View, Held> {
  protected blank(): Held {
    return { reasons: [], cannot: [] };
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
    this.put({ problem: asked, reasons: [], cannot: [] });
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

  async approve(answered: Readonly<Record<string, OverpaymentAnswer>> = {}, confirmed: readonly string[] = [], elsewhere: Elsewhere = {}, noHours: readonly string[] = []): Promise<void> {
    const now = this.state();
    if (now.kind !== 'ready') return;
    const overpaid = now.view.overpaid.flatMap(({ employmentId }) => {
      const answer = answered[employmentId];
      return answer ? [{ employment: employmentId, answer }] : [];
    });
    await this.send(() => this.#api.approveRun(now.view.run.id, overpaid, confirmed, answeredSo(elsewhere, false), noHours));
  }

  async mark(kind: MarkKind, on: string | null): Promise<void> {
    const now = this.state();
    if (now.kind !== 'ready') return;
    await this.send(() => this.#api.markRun(now.view.run.id, kind, on));
  }

  async throwAway(): Promise<boolean> {
    const now = this.state();
    if (now.kind !== 'ready') return false;
    return (await this.send(() => this.#api.throwAwayRun(now.view.run.id), 'leave')) !== undefined;
  }

  async calculateAgain(ticked: Ticked = {}, elsewhere: Elsewhere = {}): Promise<string | undefined> {
    const now = this.state();
    if (now.kind !== 'ready') return undefined;
    const leaveOut = leaveOutOf(now.cannot, ticked, carried(now.view.run), answeredSo(elsewhere, true));
    const asked = { ...again(now.view.run), ...(leaveOut.length && { leaveOut }) };
    return (await this.send(() => this.#api.calculate(asked), 'leave'))?.made;
  }

  protected read(id: string | undefined) {
    return this.#api.run(id ?? '');
  }
}
