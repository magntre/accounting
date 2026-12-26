import type { ApiError } from './api.ts';
import { approvable, dayProblem, type Kept } from './days.ts';
import { ScreenStore, type Screen } from './screen-state.ts';

type Held<Picked> = { readonly picked: Picked | undefined };

export type DaysState<View, Picked> = Screen<View, Held<Picked>>;

export abstract class DaysStore<View extends { readonly mayApprove: readonly string[] }, Picked> extends ScreenStore<View, Held<Picked>> {
  protected abstract readonly what: Kept;
  protected abstract agree(ids: readonly string[]): Promise<void>;

  pick(picked: Picked | undefined): void {
    const now = this.state();
    if (now.kind === 'ready' && !now.busy) this.put({ picked, problem: '' });
  }

  async approve(): Promise<void> {
    const now = this.state();
    if (now.kind === 'ready') await this.send(() => this.agree(approvable(now.view.mayApprove)));
  }

  protected refuse(problem: string): void {
    this.put({ problem });
  }

  protected blank(): Held<Picked> {
    return { picked: undefined };
  }

  protected told(error: ApiError, { picked }: Held<Picked>) {
    return { problem: dayProblem(this.what, error), picked };
  }
}
