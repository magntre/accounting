import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { contentPath, sizeText } from '../bank/line-files-api.ts';
import { API, SESSION } from '../services.ts';
import { documentFiles, isImage, rememberedOpen, rememberOpen, type FilesOf } from './file-panel.ts';

@Component({
  selector: 'app-file-panel',
  imports: [NoticeComponent],
  host: { '[class.closed]': '!open()' },
  template: `
    @if (files.error()) {
      <app-notice wrong>The files could not be loaded.</app-notice>
      <p><button type="button" (click)="files.reload()">Try again</button></p>
    } @else if (chosen(); as file) {
      <div class="top">
        @if (open()) {
          <h2 id="files">Files</h2>
        }
        <button type="button" class="quiet" aria-controls="file-shown" [attr.aria-expanded]="open()" (click)="toggle()">{{ open() ? 'Hide' : 'Show' }} {{ count() === 1 ? 'file' : 'files (' + count() + ')' }}</button>
      </div>
      <section id="file-shown" aria-label="Attached files" [hidden]="!open()">
        @if (open()) {
          @if (count() > 1) {
            <label>
              File shown
              <select (change)="pick($event)">
                @for (each of files.value(); track each.id) {
                  <option [value]="each.id" [selected]="each.id === file.id">{{ each.name }}</option>
                }
              </select>
            </label>
          }
          @if (!image()) {
            <p class="muted">A PDF is not previewed here. Download it to read it.</p>
          } @else if (broken() === file.id) {
            <p class="muted">This picture cannot be previewed. Download it to look at it.</p>
          } @else {
            <img [src]="path(file.id)" [alt]="file.name" loading="lazy" (error)="broken.set(file.id)" />
          }
          <p class="named">
            <a [href]="path(file.id)" [attr.download]="file.name">{{ file.name }}</a>
            <span class="muted">{{ size(file.bytes) }}</span>
          </p>
        }
      </section>
    }
  `,
  styles: `
    :host {
      flex: 2 1 22rem;
      min-width: 0;
    }
    :host(.closed) {
      flex: 0 0 auto;
    }
    :host:empty {
      display: none;
    }
    h2,
    p {
      margin: 0;
    }
    .top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--s3);
    }
    section:not([hidden]) {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      margin-top: var(--s2);
    }
    img {
      max-width: 100%;
      height: auto;
      align-self: flex-start;
      border: 1px solid var(--line);
    }
    select {
      max-width: 100%;
      color: var(--ink);
    }
    .named {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s3);
    }
    a {
      overflow-wrap: anywhere;
    }
  `,
})
export class FilePanelComponent {
  readonly of = input.required<FilesOf>();
  readonly id = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  protected readonly path = contentPath;
  protected readonly size = sizeText;

  readonly #signedIn = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? now.session : undefined;
  });

  protected readonly files = resource({
    params: () => (this.#signedIn()?.permissions?.includes('files.read') ? { of: this.of(), id: this.id() } : undefined),
    loader: ({ params }) => documentFiles(this.#api, params.of, params.id),
  });

  protected readonly count = computed(() => (this.files.hasValue() ? this.files.value().length : 0));
  protected readonly picked = linkedSignal({ source: () => this.id(), computation: () => '' });
  protected readonly chosen = computed(() => {
    if (!this.files.hasValue()) return undefined;
    const all = this.files.value();
    return all.find((file) => file.id === this.picked()) ?? all[0];
  });
  protected readonly image = computed(() => {
    const file = this.chosen();
    return !!file && isImage(file);
  });
  protected readonly broken = signal('');
  protected readonly open = linkedSignal(() => rememberedOpen(() => localStorage, this.#signedIn()?.user.name ?? ''));

  protected toggle(): void {
    const open = !this.open();
    rememberOpen(() => localStorage, this.#signedIn()?.user.name ?? '', open);
    this.open.set(open);
  }

  protected pick(event: Event): void {
    this.picked.set((event.target as HTMLSelectElement).value);
  }
}
