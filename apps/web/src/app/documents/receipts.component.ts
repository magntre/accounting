import { afterNextRender, Component, computed, effect, ElementRef, inject, Injector, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { PageComponent } from '../../../../../libs/web/src/page.component.ts';
import { API, SESSION } from '../services.ts';
import { BillFormComponent } from './bill-form.component.ts';
import { mayDiscard } from './draft-view.ts';
import { elsewherePath, elsewhereWords, ReceiptsStore } from './receipts-state.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

@Component({
  selector: 'app-receipts',
  imports: [BillFormComponent, NoticeComponent, PageComponent, RouterLink, SayDirective],
  host: {
    '(window:dragover)': 'drag($event)',
    '(window:dragleave)': 'left($event)',
    '(window:drop)': 'drop($event)',
    '(window:beforeunload)': 'unload($event)',
  },
  template: `
    @if (store.turn(); as turn) {
      @for (each of [turn]; track each.draft) {
        <app-bill-form [queued]="each" (saved)="store.saved($event)" (skipped)="store.next()" (stopped)="store.stop()" />
      }
    } @else {
    <app-page heading="Add receipts or bills">
      <a back routerLink="/purchases/bills"><span aria-hidden="true">‹</span> Bills</a>
      <p say class="muted">Each file becomes a draft bill. Nothing is in the books until it is approved.</p>
      @if (!mayWrite()) {
        <app-notice wrong>You are not allowed to enter bills.</app-notice>
      } @else {
        <p class="row">
          <button type="button" class="go" (click)="input.click()">Choose files</button>
          <span class="muted">PDF, JPEG or PNG. You can choose several, or drop them on this page.</span>
          <input #input type="file" multiple hidden accept="application/pdf,image/jpeg,image/png" (change)="take($event)" />
        </p>
        @if (over()) {
          <p class="drop">Drop the files to add them.</p>
        }
        <p appSay>{{ said() }}</p>
        @if (store.list().length) {
          <ul>
            @for (each of store.list(); track each.key) {
              <li>
                <strong>{{ each.name }}</strong>
                @switch (each.state) {
                  @case ('waiting') {
                    <span class="muted">Waiting</span>
                  }
                  @case ('adding') {
                    <span class="muted">Adding…</span>
                  }
                  @case ('added') {
                    <a [routerLink]="['/purchases/bills/drafts', each.draft]">Open draft</a>
                  }
                  @case ('removing') {
                    <span class="muted">Removing…</span>
                  }
                  @case ('removed') {
                    <span class="muted">Removed</span>
                  }
                }
                @if (each.on; as on) {
                  <p class="row">
                    This file is already on {{ words[on.kind] }}.
                    @if (path(on); as link) {
                      <a [routerLink]="link">Look at it</a>
                    }
                    <button type="button" class="quiet" [disabled]="each.state !== 'added'" (click)="store.remove(each.key)">Remove the new draft</button>
                  </p>
                }
                @if (each.problem) {
                  <app-notice wrong>{{ each.problem }}</app-notice>
                }
              </li>
            }
          </ul>
        }
        @if (store.written()) {
          <p>
            {{ store.written() }} saved, {{ store.approvable() || 'none' }} ready to approve.
            <a routerLink="/purchases/bills" [queryParams]="{ show: 'drafts' }">Open Drafts</a>
          </p>
        }
        @if (store.unwritten().length && !store.adding()) {
          <p><button type="button" (click)="store.writeUp()">Write them up ({{ store.unwritten().length }})</button></p>
        }
      }
    </app-page>
    }
  `,
  styles: `
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s1) var(--s3);
      align-items: center;
      padding: var(--s3) 0;
      border-bottom: 1px solid var(--line);
      overflow-wrap: anywhere;
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s2) var(--s3);
      align-items: center;
    }
    .drop {
      margin: 0;
      padding: var(--s6);
      border: 2px dashed var(--line);
      text-align: center;
    }
    li p,
    li app-notice {
      flex-basis: 100%;
      margin: 0;
    }
  `,
})
export class ReceiptsComponent {
  readonly #session = inject(SESSION);
  private readonly form = viewChild(BillFormComponent);
  protected readonly store = new ReceiptsStore(inject(API));
  protected readonly words = elsewhereWords;
  protected readonly path = elsewherePath;

  protected readonly mayWrite = computed(() => {
    const now = this.#session.state();
    return mayDiscard(now.kind === 'signed-in' ? now.session.permissions : undefined);
  });

  protected readonly ready = computed(() => this.store.list().filter(({ state }) => state === 'added').length);

  protected readonly said = computed(() => {
    const list = this.store.list();
    if (!list.length) return '';
    const left = list.filter(({ state }) => state === 'waiting' || state === 'adding').length;
    if (left) return `Adding ${list.length - left + 1} of ${list.length}. Stay on this page until it is done.`;
    const failed = list.filter(({ state }) => state === 'failed').length;
    return `${this.ready()} added.${failed ? ` ${failed} not added.` : ''}`;
  });

  protected readonly over = signal(false);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    const injector = inject(Injector);
    let was = false;
    effect(() => {
      const writing = this.store.turn() !== null;
      if (was && !writing) afterNextRender(() => host.nativeElement.querySelector<HTMLElement>('h1')?.focus(), { injector });
      was = writing;
    });
  }

  mayLeave(): boolean {
    if (!(this.form()?.mayLeave() ?? true)) return false;
    return !this.store.adding() || confirm('Files are still being added. If you leave, you will not see which were added. Leave this page?');
  }

  protected unload(event: Event): void {
    if (this.store.adding()) event.preventDefault();
  }

  protected drag(event: DragEvent): void {
    if (!this.#hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = this.#takes() ? 'copy' : 'none';
    this.over.set(this.#takes());
  }

  protected left(event: DragEvent): void {
    if (!event.relatedTarget) this.over.set(false);
  }

  protected drop(event: DragEvent): void {
    this.over.set(false);
    if (!this.#hasFiles(event)) return;
    event.preventDefault();
    if (this.#takes()) void this.store.add([...event.dataTransfer!.files]);
  }

  #hasFiles(event: DragEvent): boolean {
    return !!event.dataTransfer?.types.includes('Files');
  }

  #takes(): boolean {
    return this.mayWrite() && !this.store.turn();
  }

  protected take(event: Event): void {
    const from = event.target as HTMLInputElement;
    const files = [...(from.files ?? [])];
    from.value = '';
    void this.store.add(files);
  }
}
