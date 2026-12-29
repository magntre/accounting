import { Component, computed, ElementRef, inject, Injector, signal, type WritableSignal } from '@angular/core';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';
import type { Account, FixedAsset } from '../../../../../libs/api/src/routes.ts';
import { ApiError } from '../api.ts';
import { journalSession } from '../journals/session.ts';
import { ReportStore } from '../reports/report-state.ts';
import { API } from '../services.ts';
import { AssetsImportComponent } from './assets-import.component.ts';
import { addFixedAsset, fixedAssets, removeFixedAsset } from './assets-api.ts';
import { addedWords, assetAccounts, assetProblem, assetView, broughtWords, methods, removedWords, removeQuestion, requestIds, typedAsset, type AssetText } from './assets-view.ts';
import { chart } from './books-api.ts';

type Shown = { assets: readonly FixedAsset[]; accounts: readonly Account[] };

@Component({
  selector: 'app-assets',
  imports: [AssetsImportComponent, NoticeComponent, PageComponent, SayDirective],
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
          @if (removed()) {
            <p class="removed" appSay tabindex="-1">{{ removed() }}</p>
          }
          @if (listed().length) {
            <table class="rows">
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  <th scope="col">In use from</th>
                  <th scope="col" class="amount">Cost</th>
                  <th scope="col">Method and rate</th>
                  <th scope="col">Brought over or Boost</th>
                  <th scope="col"><span class="visually-hidden">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                @for (shown of listed(); track shown.id) {
                  <tr>
                    <td class="details">{{ shown.name }}<span>{{ shown.account }}</span></td>
                    <td class="day"><span class="stacked">Bought {{ shown.bought }}, in use from </span>{{ shown.available }}</td>
                    <td class="amount"><span class="stacked">Cost </span>{{ shown.cost }}</td>
                    <td>{{ shown.method }}</td>
                    <td>{{ shown.carried }}</td>
                    <td>
                      @if (session.may('assets.update') && asked() !== shown.id) {
                        <button type="button" [attr.data-remove]="shown.id" [disabled]="busy()" [attr.aria-label]="'Remove ' + shown.name" (click)="ask(shown.id)">Remove</button>
                      }
                    </td>
                  </tr>
                  @if (asked() === shown.id) {
                    <tr>
                      <td colspan="6">
                        <p>{{ question(shown.name) }}</p>
                        @if (refused()) {
                          <app-notice wrong>{{ refused() }}</app-notice>
                        }
                        <p class="actions">
                          <button type="button" class="go" [disabled]="busy()" (click)="remove(shown.id, shown.name)">Remove</button>
                          <button type="button" class="cancel" [disabled]="busy()" (click)="keep(shown.id)">Cancel</button>
                        </p>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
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
                <label class="check"><input type="checkbox" name="claimBoost" /> Claim Investment Boost on it: nobody has used it in New Zealand before, and it is not a dwelling</label>
              }
              @if (problem()) {
                <app-notice wrong>{{ problem() }}</app-notice>
              }
              @if (added()) {
                <p appSay>{{ added() }}</p>
              }
              <p><button type="submit" class="go" [disabled]="busy()">Add asset</button></p>
            </form>
            <app-assets-import [choices]="choices()" (added)="imported($event)" />
          }
        }
      }
    </app-page>
  `,
  styles: `
    h2,
    p {
      margin: 0;
    }
    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .removed {
      margin-bottom: var(--s3);
    }
    .rows .details {
      width: auto;
    }
    .details span {
      display: block;
      font-weight: 400;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
      margin-top: var(--s2);
    }
    @media (max-width: 1023px) {
      table,
      tbody,
      tr,
      td {
        display: block;
      }
      thead {
        display: none;
      }
      tr {
        padding: var(--s2) var(--s3);
        border-bottom: 1px solid var(--line);
      }
      .rows td {
        padding: 0;
        border: 0;
        text-align: left;
        white-space: normal;
      }
    }
    @media (min-width: 1024px) {
      .stacked {
        display: none;
      }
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
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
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
  protected readonly asked = signal('');
  protected readonly refused = signal('');
  protected readonly added = signal('');
  protected readonly removed = signal('');
  protected readonly question = removeQuestion;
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
    else void this.#send(this.problem, async () => {
      await addFixedAsset(this.#api, asset);
      this.#ids.sent();
      this.brought.set(false);
      form.reset();
      await this.store.refresh(undefined);
      this.added.set(addedWords(asset.name));
    });
  }

  protected async imported(count: number): Promise<void> {
    this.removed.set('');
    this.added.set('');
    await this.store.refresh(undefined);
    this.removed.set(broughtWords(count));
    this.#focus('.removed');
  }

  protected ask(id: string): void {
    this.refused.set('');
    this.asked.set(id);
    this.#focus('.cancel');
  }

  protected keep(id: string): void {
    this.asked.set('');
    this.#focus(`[data-remove="${CSS.escape(id)}"]`);
  }

  protected remove(id: string, name: string): void {
    void this.#send(this.refused, async () => {
      await removeFixedAsset(this.#api, id);
      await this.store.refresh(undefined);
      this.asked.set('');
      this.removed.set(removedWords(name));
      this.#focus('.removed');
    });
  }

  async #send(problem: WritableSignal<string>, work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    for (const words of [this.problem, this.refused, this.added, this.removed]) words.set('');
    try {
      await work();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      problem.set(assetProblem(error));
    } finally {
      this.busy.set(false);
    }
  }

  #focus(selector: string): void {
    focusAfterRender(this.#host.nativeElement, selector, this.#injector);
  }
}
