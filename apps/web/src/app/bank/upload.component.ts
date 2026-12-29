import { afterNextRender, Component, computed, ElementRef, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatAmount, formatDay } from '../../../../../libs/web/src/format.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API } from '../services.ts';
import { taking, UploadStore } from './upload-state.ts';
import { BankUploadsComponent } from './uploads.component.ts';
import { preview, problem, rowProblem, takeLabel, takenWords, verdictWords } from './upload-texts.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';

@Component({
  selector: 'app-bank-upload',
  imports: [BankUploadsComponent, NoticeComponent, RouterLink, PageComponent],
  template: `
    @let now = store.accounts();
    @let step = store.upload();
    @let busy = step.kind === 'checking' || step.kind === 'taking';
    <app-page heading="Bank files">
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading accounts…</p>
        }
        @case ('failed') {
          <app-notice wrong>
            The bank accounts could not be loaded. Nothing was changed.
            @if (now.error.requestId) {
              Reference: {{ now.error.requestId }}
            }
          </app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('ready') {
          @if (!now.account) {
            <p>There is no bank account yet. <a routerLink="/bank/accounts">Add a bank account</a></p>
          } @else {
            <form (submit)="check($event, chosen)">
              <label>
                Bank account
                <select #account [disabled]="busy" (change)="store.choose(account.value)">
                  @for (each of now.accounts; track each.id) {
                    <option [value]="each.id" [selected]="each.id === now.account.id">{{ each.label }}</option>
                  }
                </select>
              </label>
              <label>
                Bank file (CSV)
                <input #chosen type="file" accept=".csv,text/csv" [disabled]="busy" (change)="noFile.set(false); store.forget()" />
              </label>
              <p class="muted">The export as the bank gives it. Checking takes nothing in.</p>
              @if (noFile()) {
                <app-notice wrong>Choose a file first.</app-notice>
              }
              <button type="submit" [disabled]="busy">Check file</button>
            </form>
            <div class="outcome" tabindex="-1">
              @switch (step.kind) {
                @case ('checking') {
                  <p class="muted" role="status">Checking the file…</p>
                }
                @case ('taken') {
                  <app-notice>{{ takenWords(step.result, step.shown) }}</app-notice>
                  <p><a routerLink="/bank/lines" [queryParams]="{ account: now.account.id }">Code the lines</a></p>
                }
                @case ('arrived') {
                  <app-notice>The lines were taken in: the account holds them now.</app-notice>
                  <p><a routerLink="/bank/lines" [queryParams]="{ account: now.account.id }">Code the lines</a></p>
                }
                @case ('failed') {
                  <app-notice wrong>
                    {{ problem(step.step, step.error) }}
                    @if (step.error.requestId) {
                      Reference: {{ step.error.requestId }}
                    }
                  </app-notice>
                  @if (step.error.details.length) {
                    <ul>
                      @for (detail of step.error.details.slice(0, 20); track $index) {
                        <li>{{ rowProblem(detail, step.headings) }}</li>
                      }
                    </ul>
                    @if (step.error.details.length > 20) {
                      <p>And {{ step.error.details.length - 20 }} more.</p>
                    }
                  }
                }
                @case ('idle') {}
                @default {
                  @let seen = view();
                  @if (step.changed) {
                    <app-notice wrong>The account changed since you checked, so nothing was taken in. Look at the lines again.</app-notice>
                  }
                  <app-notice>{{ seen?.summary }} Nothing is taken in yet.</app-notice>
                  @if (seen?.leftOut) {
                    <p class="muted">{{ seen?.leftOut }}</p>
                  }
                  @if (taking(step.result, step.add); as count) {
                    <button class="go" type="button" [disabled]="busy" (click)="take()">{{ takeLabel(count) }}</button>
                  } @else {
                    <p>Nothing new to take in.</p>
                  }
                  @if (step.result.lines.length) {
                    <table class="rows">
                      <caption class="muted">What the file would bring into {{ now.account.label }}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Date</th>
                          <th scope="col">Details</th>
                          <th scope="col" class="amount">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (line of seen?.rows; track line.row) {
                          <tr>
                            <td class="day">{{ day(line.date) }}</td>
                            <td class="details">
                              {{ line.description }}
                              <span class="muted">{{ verdictWords[line.verdict] }}</span>
                              @if (line.verdict === 'possible' || line.verdict === 'known') {
                                <label class="check">
                                  <input #tick type="checkbox" [attr.aria-label]="'Take in anyway: ' + line.description + ', ' + day(line.date)" [checked]="step.add.has(line.row)" [disabled]="busy" (change)="store.tick(line.row, tick.checked)" />
                                  Take in anyway
                                </label>
                              }
                            </td>
                            <td class="amount" [class.muted]="line.verdict !== 'new' && !step.add.has(line.row)">{{ amount(line.amount.amount, now.account.decimals) }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                    @if (seen?.more) {
                      <p class="muted">And {{ seen?.more }} more lines, none of them in doubt.</p>
                    }
                  }
                }
              }
            </div>
            <app-bank-uploads [account]="now.account.id" [taken]="takenUpload()" />
          }
        }
      }
    </app-page>
  `,
  styles: `
    form,
    .outcome {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s3);
    }
    ul {
      margin: 0;
    }
    table {
      align-self: stretch;
    }
    .details > span {
      display: block;
      font-weight: 400;
    }
    .details label {
      flex-direction: row;
      align-items: center;
      gap: var(--s2);
      min-height: var(--control);
    }
    .details input {
      width: auto;
    }
  `,
})
export class BankUploadComponent {
  protected readonly store = new UploadStore(inject(API));
  protected readonly noFile = signal(false);
  protected readonly problem = problem;
  protected readonly rowProblem = rowProblem;
  protected readonly takeLabel = takeLabel;
  protected readonly takenWords = takenWords;
  protected readonly taking = taking;
  protected readonly verdictWords = verdictWords;
  protected readonly amount = formatAmount;
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #year = new Date().getFullYear();

  readonly #result = computed(() => {
    const step = this.store.upload();
    return step.kind === 'checked' || step.kind === 'taking' ? step.result : undefined;
  });
  protected readonly view = computed(() => {
    const result = this.#result();
    return result && preview(result);
  });

  protected readonly takenUpload = computed(() => {
    const step = this.store.upload();
    if (step.kind === 'taken') return step.result.upload;
    return step.kind === 'arrived' || (step.kind === 'failed' && step.step === 'take') ? 'unsure' : null;
  });

  constructor() {
    void this.store.load();
  }

  protected day(date: string): string {
    return formatDay(date, this.#year);
  }

  protected async check(event: Event, chosen: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const file = chosen.files?.[0];
    this.noFile.set(!file);
    if (!file) return chosen.focus();
    await this.store.check(file);
    this.#showOutcome();
  }

  protected async take(): Promise<void> {
    await this.store.take();
    this.#showOutcome();
  }

  #showOutcome(): void {
    afterNextRender(() => this.#host.nativeElement.querySelector<HTMLElement>('.outcome')?.focus(), { injector: this.#injector });
  }
}
