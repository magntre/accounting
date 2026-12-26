import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, type OnInit } from '@angular/core';
import type { ShownPermission } from '../../../../../libs/api/src/routes.ts';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { contentPath, type AttachedFile } from './line-files-api.ts';
import { LineFilesStore } from './line-files-state.ts';

@Component({
  selector: 'app-line-files',
  imports: [NoticeComponent],
  template: `
    @if (may('files.read')) {
      @let now = store.state();
      <section aria-label="Files">
        @switch (now.kind) {
          @case ('loading') {
            <p class="muted" role="status">Loading files…</p>
          }
          @case ('failed') {
            <app-notice wrong>The files on this line could not be loaded. {{ now.problem }}</app-notice>
            <p><button type="button" (click)="store.load()">Try again</button></p>
          }
          @case ('ready') {
            @if (now.files.length) {
              <ul>
                @for (file of now.files; track file.id) {
                  <li>
                    <a [href]="path(file.id)" [attr.download]="file.name">{{ file.name }}</a>
                    <span class="muted">{{ size(file.bytes) }}</span>
                    @if (may('bank.lines.files.remove')) {
                      <button type="button" class="quiet" [attr.aria-label]="'Remove ' + file.name" [disabled]="!!now.busy" (click)="remove(file)">Remove</button>
                    }
                  </li>
                }
              </ul>
            }
            @if (may('bank.lines.files.add')) {
              <label>
                Attach a file (PDF, JPEG or PNG)
                <input type="file" accept="application/pdf,image/jpeg,image/png" [disabled]="!!now.busy" (change)="add($event)" />
              </label>
              @if (now.storage.nearlyFull) {
                <p class="muted">The room for files is nearly full.</p>
              }
            }
            <p class="muted" role="status">{{ now.busy === 'attaching' ? 'Attaching…' : now.said }}</p>
            @if (now.problem) {
              <app-notice wrong>{{ now.problem }}</app-notice>
            }
          }
        }
      </section>
    }
  `,
  styles: `
    section {
      margin-top: var(--s3);
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s2);
    }
    a {
      overflow-wrap: anywhere;
    }
    input {
      max-width: 100%;
    }
    [role='status'] {
      margin-top: var(--s3);
    }
    [role='status']:empty {
      margin: 0;
    }
  `,
})
export class LineFilesComponent implements OnInit {
  readonly line = input.required<string>();
  readonly #api = inject(API);
  readonly #session = inject(SESSION);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #permissions = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' ? (now.session.permissions ?? []) : [];
  });
  protected store!: LineFilesStore;
  protected readonly path = contentPath;

  ngOnInit(): void {
    this.store = new LineFilesStore(this.#api, this.line());
    if (this.may('files.read')) void this.store.load();
  }

  protected may(permission: ShownPermission): boolean {
    return this.#permissions().includes(permission);
  }

  protected size(bytes: number): string {
    return bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
  }

  protected add(event: Event): void {
    const chosen = event.target as HTMLInputElement;
    const file = chosen.files?.[0];
    chosen.value = '';
    if (file) void this.store.add(file).then(() => this.#focus());
  }

  protected remove(file: AttachedFile): void {
    void this.store.remove(file).then(() => this.#focus());
  }

  #focus(): void {
    afterNextRender(() => {
      const host = this.#host.nativeElement;
      if (document.activeElement !== document.body && !host.contains(document.activeElement)) return;
      (host.querySelector<HTMLElement>('input') ?? host.querySelector<HTMLElement>('a, button'))?.focus();
    }, { injector: this.#injector });
  }
}
