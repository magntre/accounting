import { Component, computed, DestroyRef, inject, signal, ElementRef, Injector } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { focusAfterRender } from '../../../../../libs/web/src/focus.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { documentLine, pageWords, type Books } from '../documents/documents-view.ts';
import { today } from '../reports/report-texts.ts';
import { API, SESSION } from '../services.ts';
import { ContactFormComponent } from './contact-form.component.ts';
import { contactProblem, ContactStore, type Typed } from './contact-state.ts';

@Component({
  selector: 'app-contact',
  imports: [ContactFormComponent, NoticeComponent, PageComponent, RouterLink],
  template: `
    @let now = store.now();
    <app-page [heading]="heading()">
      @if (now.kind === 'ready' && !now.contact.fromSender && !changing()) {
        <button action type="button" (click)="changing.set(true)">Change</button>
      }
      <a back routerLink=".."><span aria-hidden="true">‹</span> Contacts</a>
      @switch (now.kind) {
        @case ('loading') {
          <p class="muted" role="status">Loading the contact…</p>
        }
        @case ('failed') {
          <app-notice wrong>
            {{ words(now.error) }}
            @if (now.error.requestId) {
              Reference: {{ now.error.requestId }}
            }
          </app-notice>
          <p><button type="button" (click)="store.load()">Try again</button></p>
        }
        @case ('new') {
          <app-contact-form [saving]="store.saving()" [problem]="store.problem()" (save)="save($event)" (cancel)="leave()" />
        }
        @case ('ready') {
          @if (changing()) {
            <app-contact-form [contact]="now.contact" [saving]="store.saving()" [problem]="store.problem()" (save)="save($event)" (cancel)="stop()" (reload)="stop()" />
          } @else {
            @if (now.contact.fromSender) {
              <p class="muted">Another system sends this contact, so it is changed there.</p>
            }
            @if (details().length) {
              <section>
                <h2>About this contact</h2>
                <dl class="about">
                  @for (detail of details(); track detail.label) {
                    <dt class="muted">{{ detail.label }}</dt>
                    <dd>{{ detail.value }}</dd>
                  }
                </dl>
              </section>
            }
            @for (part of open(); track part.heading) {
              <section>
                <h2 [id]="part.page">{{ part.heading }}</h2>
                <table class="rows" [attr.aria-labelledby]="part.page">
                  <thead>
                    <tr>
                      <th scope="col">{{ part.one }}</th>
                      <th scope="col" class="amount">Total</th>
                      <th scope="col" class="amount">Owing</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (line of part.lines; track line.id) {
                      <tr>
                        <td class="details">
                          <a [routerLink]="['/', part.section, part.page, line.id]">{{ line.number }}</a>
                          <span [class]="line.late ? 'wrong' : 'muted'">{{ line.due }}</span>
                          @if (line.notBooked) {
                            <span class="wrong">{{ line.notBooked }}</span>
                          }
                        </td>
                        <td class="amount">{{ line.total }}</td>
                        <td class="amount">
                          {{ line.owing }}
                          @if (line.over) {
                            <span class="muted">{{ line.over }}</span>
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </section>
            } @empty {
              <p>No open invoices or bills for this contact.</p>
            }
            @if (now.contact.more) {
              <p class="muted">Only the newest open invoices and bills are listed. There are older ones.</p>
            }
          }
        }
      }
    </app-page>
  `,
  styles: `
    p {
      margin: 0;
    }
    h2 {
      margin: 0 0 var(--s2);
    }
    section + section {
      margin-top: var(--s4);
    }
    .details > span,
    .amount span {
      display: block;
      font-weight: 400;
    }
    .wrong {
      color: var(--late);
    }
  `,
})
export class ContactComponent {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #route = inject(ActivatedRoute);
  readonly #router = inject(Router);
  readonly #session = inject(SESSION);
  protected readonly store = new ContactStore(inject(API), null);
  protected readonly words = contactProblem;
  protected readonly changing = signal(false);

  protected readonly heading = computed(() => {
    const now = this.store.now();
    return now.kind === 'ready' ? now.contact.name : now.kind === 'new' ? 'Add a contact' : 'Contact';
  });

  protected readonly details = computed(() => {
    const now = this.store.now();
    if (now.kind !== 'ready') return [];
    const { email, country, addressLines, taxNumber } = now.contact;
    return [
      { label: 'Email', value: email },
      { label: 'Address', value: addressLines.join('\n') },
      { label: 'Country', value: country },
      { label: 'GST or tax number', value: taxNumber },
    ].filter((detail) => detail.value);
  });

  protected readonly open = computed(() => {
    const now = this.store.now();
    const session = this.#session.state();
    if (now.kind !== 'ready') return [];
    const { currency, timeZone } = session.kind === 'signed-in' ? session.session : { currency: '', timeZone: 'UTC' };
    const books: Books = { currency, today: today(timeZone) };
    return (['sales', 'purchases'] as const)
      .map((kind) => ({
        section: kind,
        page: pageWords[kind].many,
        heading: `Open ${pageWords[kind].many}`,
        one: pageWords[kind].one,
        lines: now.contact[kind].map((row) => documentLine(row, kind, books)),
      }))
      .filter((part) => part.lines.length);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.store.close());
    this.#route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      this.changing.set(false);
      void this.store.open(params.get('id'));
    });
  }

  protected async save(typed: Typed): Promise<void> {
    const id = await this.store.save(typed);
    if (id === null) return;
    if (this.store.now().kind === 'new') await this.#router.navigate(['..', id], { relativeTo: this.#route });
    else await this.stop();
  }

  protected async stop(): Promise<void> {
    this.changing.set(false);
    await this.store.load();
    focusAfterRender(this.#host.nativeElement, 'button[action]', this.#injector);
  }

  protected leave(): void {
    void this.#router.navigate(['..'], { relativeTo: this.#route });
  }
}
