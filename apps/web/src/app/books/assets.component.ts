import { Component, computed, inject, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import type { Account, FixedAsset } from '../../../../../libs/api/src/routes.ts';
import { ApiError } from '../api.ts';
import { journalSession } from '../journals/session.ts';
import { ReportStore } from '../reports/report-state.ts';
import { API } from '../services.ts';
import { addFixedAsset, fixedAssets, removeFixedAsset } from './assets-api.ts';
import { assetAccounts, assetProblem, assetView, methods, requestIds, typedAsset, type AssetText } from './assets-view.ts';
import { chart } from './books-api.ts';

type Shown = { assets: readonly FixedAsset[]; accounts: readonly Account[] };

@Component({
  selector: 'app-assets',
  imports: [NoticeComponent, PageComponent],
  template: `
    @let now = store.state();
    <app-page heading="Fixed assets">
      <p class="muted">The things the business keeps and writes down over time. Adding one books nothing: the bill or bank line that paid for it does that. Depreciation is not worked out on this page yet.</p>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading…</p>
        }
        @case ('failed') {
          <app-notice wrong>We could not read the register.</app-notice>
          <p><button type="button" (click)="load()">Try again</button></p>
        }
        @case ('ready') {
          @if (listed().length) {
            <ul>
              @for (shown of listed(); track shown.id) {
                <li>
                  <strong>{{ shown.name }}</strong>
                  @for (line of shown.lines; track line) {
                    <div>{{ line }}</div>
                  }
                  @if (session.may('assets.update')) {
                    <button type="button" class="quiet" [disabled]="busy()" [attr.aria-label]="'Remove ' + shown.name" (click)="remove(shown.id)">Remove</button>
                  }
                </li>
              }
            </ul>
          } @else {
            <p class="muted">No assets yet.</p>
          }
          @if (session.may('assets.update')) {
            <form aria-labelledby="add" #form (submit)="add($event, form)" (input)="problem.set('')">
              <h2 id="add">Add an asset</h2>
              <p class="muted">A mistake is corrected by removing the asset and adding it again.</p>
              <div class="fields">
                <label>Name <input name="name" required maxlength="100" autocomplete="off" /></label>
                <label>
                  Asset account
                  <select name="account" required>
                    <option value="">Choose one</option>
                    @for (each of choices(); track each.code) {
                      <option [value]="each.code">{{ each.code }} {{ each.name }}</option>
                    }
                  </select>
                </label>
                <label>
                  Accumulated depreciation account, if you keep one
                  <select name="accumulated">
                    <option value="">None</option>
                    @for (each of choices(); track each.code) {
                      <option [value]="each.code">{{ each.code }} {{ each.name }}</option>
                    }
                  </select>
                </label>
                <label>Bought on <input type="date" name="bought" required /></label>
                <label>In use from <input type="date" name="available" required /></label>
                <label>Cost, without GST you claim back <input name="cost" required inputmode="decimal" autocomplete="off" /></label>
                <label>
                  Method
                  <select name="method">
                    @for (each of methodChoices; track each[0]) {
                      <option [value]="each[0]">{{ each[1] }}</option>
                    }
                  </select>
                </label>
                <label>Rate, % a year <input name="rate" required inputmode="decimal" autocomplete="off" /></label>
              </div>
              <label class="check"><input type="checkbox" name="building" /> It is a building</label>
              <label class="check"><input #over type="checkbox" name="brought" (change)="brought.set(over.checked)" /> I already had it and am bringing it over from my old system</label>
              @if (brought()) {
                <div class="fields">
                  <label>Brought over at, the last day of a financial year <input type="date" name="at" required /></label>
                  <label>Tax value at that day <input name="taxValue" required inputmode="decimal" autocomplete="off" /></label>
                  <label>Investment Boost claimed on it, if any <input name="boostToDate" inputmode="decimal" autocomplete="off" /></label>
                </div>
              } @else {
                <label class="check"><input type="checkbox" name="claimBoost" /> Claim Investment Boost on it</label>
              }
              @if (problem()) {
                <app-notice wrong>{{ problem() }}</app-notice>
              }
              <p><button type="submit" class="go" [disabled]="busy()">Add asset</button></p>
            </form>
          }
        }
      }
    </app-page>
  `,
  styles: `
    ul,
    h2,
    p {
      margin: 0;
    }
    ul {
      padding: 0;
      list-style: none;
      display: grid;
      gap: var(--s3);
    }
    li {
      display: grid;
      justify-items: start;
      gap: var(--s1);
      overflow-wrap: anywhere;
    }
    form {
      display: grid;
      gap: var(--s3);
      margin-top: var(--s4);
      max-width: 44rem;
    }
    .fields {
      display: grid;
      gap: var(--s3);
      grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    }
    .fields label {
      display: grid;
      align-content: end;
      gap: var(--s1);
      min-width: 0;
    }
  `,
})
export class AssetsComponent {
  readonly #api = inject(API);
  protected readonly session = journalSession();
  protected readonly store = new ReportStore<void, Shown>(async () => {
    const [assets, accounts] = await Promise.all([fixedAssets(this.#api), chart(this.#api)]);
    return { assets, accounts };
  });
  protected readonly listed = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? now.report.assets.map((each) => assetView(each, this.session.decimals())) : [];
  });
  protected readonly choices = computed(() => {
    const now = this.store.state();
    return now.kind === 'ready' ? assetAccounts(now.report.accounts) : [];
  });
  protected readonly brought = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly methodChoices = Object.entries(methods);
  readonly #ids = requestIds(() => crypto.randomUUID());

  constructor() {
    this.load();
  }

  protected load(): void {
    void this.store.load();
  }

  protected add(event: Event, form: HTMLFormElement): void {
    event.preventDefault();
    const entered = new FormData(form);
    const written = (name: string) => String(entered.get(name) ?? '');
    const text: AssetText = {
      name: written('name'),
      account: written('account'),
      accumulated: written('accumulated'),
      building: entered.has('building'),
      bought: written('bought'),
      available: written('available'),
      cost: written('cost'),
      method: written('method') === 'straight_line' ? 'straight_line' : 'diminishing_value',
      rate: written('rate'),
      brought: entered.has('brought'),
      claimBoost: entered.has('claimBoost'),
      at: written('at'),
      taxValue: written('taxValue'),
      boostToDate: written('boostToDate'),
    };
    const asset = typedAsset(this.#ids.of(text), text, this.session.decimals());
    if (typeof asset === 'string') this.problem.set(asset);
    else void this.#send(async () => {
      await addFixedAsset(this.#api, asset);
      this.#ids.sent();
      this.brought.set(false);
      form.reset();
    });
  }

  protected remove(id: string): void {
    void this.#send(() => removeFixedAsset(this.#api, id));
  }

  async #send(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.problem.set('');
    try {
      await work();
      await this.store.load(undefined, true);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.problem.set(assetProblem(error));
    } finally {
      this.busy.set(false);
    }
  }
}
