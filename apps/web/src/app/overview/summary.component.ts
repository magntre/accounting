import { Component, computed, ElementRef, inject, Injector, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { bankAccounts } from '../bank/bank-api.ts';
import { chart, failure, readOpening } from '../books/books-api.ts';
import { API } from '../services.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { taxRegistration } from '../tax/registration-api.ts';
import { firstSteps, unfinished } from './first-steps.ts';
import { saveSummaryLayout, summaryLayout } from './layout-api.ts';
import { ArrangeComponent } from './widgets/arrange.component.ts';
import { arranged, banded, toSave, type Arranged } from './widgets/arrange.ts';
import { visibleWidgets } from './widgets/registry.ts';
import { SummaryPartComponent } from './widgets/part.component.ts';

const unread = (error: unknown) => {
  failure(error);
  return null;
};

@Component({
  selector: 'app-summary',
  imports: [NoticeComponent, RouterLink, PageComponent, SummaryPartComponent, ArrangeComponent],
  template: `
    <app-page heading="Summary">
      @if (layout.hasValue() && !draft()) {
        <button action type="button" class="arrange" (click)="start()">Arrange this page</button>
      }
      @if (steps.error()) {
        <app-notice wrong>We could not read your first steps.</app-notice>
        <button type="button" (click)="steps.reload()">Try again</button>
      } @else if (unfinished(steps.value())) {
        <section aria-labelledby="steps-heading">
          <h2 id="steps-heading">First steps</h2>
          <table class="rows fit" aria-labelledby="steps-heading">
            <thead>
              <tr>
                <th scope="col">Step</th>
                <th scope="col">State</th>
              </tr>
            </thead>
            <tbody>
              @for (step of steps.value(); track step.path) {
                <tr>
                  <td class="details"><a [routerLink]="step.path">{{ step.label }}</a></td>
                  <td>{{ step.state }}</td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      }
      @if (layout.error()) {
        <app-notice wrong>We could not read how you arranged this page.</app-notice>
        <button type="button" (click)="layout.reload()">Try again</button>
      }
    </app-page>
    @if (draft(); as list) {
      <app-arrange [list]="list" [busy]="busy()" [failed]="failed()" (changed)="draft.set($event)" (save)="save(list)" (cancel)="close()" (usual)="save(null)" />
    }
    <div class="widgets">
      @for (band of shown(); track $index) {
        <div class="band" [class.halves]="band.length === 2">
          @for (column of band; track $index) {
            <div class="column">
              @for (widget of column; track widget.id) {
                <app-summary-part [style.order]="widget.at" [part]="widget.id" [heading]="widget.title" />
              }
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    h2 {
      margin: 0 0 var(--s2);
      font-size: var(--body);
    }
    .widgets {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
    }
    .band,
    .column {
      display: contents;
    }
    @media screen and (min-width: 64rem) {
      .band,
      .column {
        display: flex;
        flex-direction: column;
        gap: var(--s2);
      }
      .halves {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        align-items: start;
      }
    }
  `,
})
export class SummaryComponent {
  readonly #api = inject(API);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #known = visibleWidgets(() => true);
  protected readonly layout = resource({ loader: () => summaryLayout(this.#api) });
  protected readonly draft = signal<Arranged[] | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);
  readonly #saved = computed(() => (this.layout.hasValue() ? this.layout.value() : null));
  protected readonly shown = computed(() => (this.layout.status() === 'loading' ? [] : banded(this.draft() ?? arranged(this.#saved(), this.#known))));
  protected readonly unfinished = unfinished;
  protected readonly steps = resource({
    loader: async () => {
      const [accounts, { opening }, banks, gst] = await Promise.all([
        chart(this.#api),
        readOpening(this.#api),
        bankAccounts(this.#api).then((held) => held.length, unread),
        taxRegistration(this.#api).then(({ history, declined }) => ({ registered: history.length > 0, declined }), unread),
      ]);
      return firstSteps(accounts, opening, banks, gst);
    },
  });

  protected start(): void {
    this.failed.set(false);
    this.draft.set(arranged(this.#saved(), this.#known));
  }

  protected close(): void {
    this.draft.set(undefined);
    focusAfterRender(this.#host.nativeElement, '.arrange', this.#injector);
  }

  protected async save(list: Arranged[] | null): Promise<void> {
    this.busy.set(true);
    this.failed.set(false);
    try {
      this.layout.set(await saveSummaryLayout(this.#api, list ? toSave(list, this.#saved()) : []));
      this.close();
    } catch (error) {
      failure(error);
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
