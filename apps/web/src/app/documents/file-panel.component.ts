import { Component, computed, inject, Injector, input, linkedSignal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { contentPath, sizeText, type AttachedFile } from '../files/files-api.ts';
import { ChooseFileComponent, FilesNewsComponent, focusFiles } from './files-parts.ts';
import { FileViewComponent } from './file-view.component.ts';
import type { PageFiles } from './file-panel.ts';

@Component({
  selector: 'app-file-panel',
  imports: [ChooseFileComponent, FilesNewsComponent, FileViewComponent, NoticeComponent],
  host: { '[class.closed]': '!!files().ready() && !files().open()', '[class.listed]': 'files().listed()' },
  template: `
    @if (files().may().read) {
      @if (files().store().state().kind === 'failed') {
        <app-notice wrong>The files could not be loaded. {{ problem() }}</app-notice>
        <p><button type="button" (click)="files().store().load()">Try again</button></p>
      } @else if (files().ready(); as now) {
        @if (files().chosen(); as file) {
          @let count = now.files.length;
          @let busy = !!now.busy;
          @if (files().open()) {
            <div class="titled">
              <h2 id="files">Files</h2>
              @if (!files().listed()) {
                <button type="button" class="quiet" data-files="toggle" aria-controls="file-shown" aria-expanded="true" (click)="hide()">Hide {{ count === 1 ? 'file' : 'files (' + count + ')' }}</button>
              }
            </div>
          }
          <section id="file-shown" aria-label="Attached files" [hidden]="!files().open()">
            @if (files().open()) {
              @if (count > 1) {
                <label>
                  {{ files().listed() ? 'File' : 'File shown' }}
                  <select (change)="pick($event)">
                    @for (each of now.files; track each.id) {
                      <option [value]="each.id" [selected]="each.id === file.id">{{ each.name }}</option>
                    }
                  </select>
                </label>
              }
              @if (!files().listed()) {
                <app-file-view [file]="file" />
              }
              <p class="named">
                <a [href]="path(file.id)" [attr.download]="file.name">{{ file.name }}</a>
                <span class="muted">{{ size(file.bytes) }}</span>
              </p>
              <div class="change">
                @if (asking()) {
                  <p>Remove {{ file.name }} from this {{ files().noun }}?</p>
                  <button type="button" [disabled]="busy" (click)="remove(file)">Remove it</button>
                  <button type="button" class="quiet" data-files="keep" [disabled]="busy" (click)="ask(false)">Keep it</button>
                } @else {
                  @if (files().may().add) {
                    <app-choose-file [busy]="busy" (chosen)="add($event)" />
                  }
                  @if (files().may().remove) {
                    <button type="button" class="quiet" data-files="remove" [disabled]="busy" (click)="ask(true)">Remove this file</button>
                  }
                }
                <app-files-news [files]="files()" />
              </div>
            }
          </section>
        }
      }
    }
  `,
  styles: `
    :host {
      flex: 2 1 22rem;
      min-width: 0;
    }
    :host(.listed) {
      flex-basis: 100%;
    }
    :host(.closed) {
      display: none;
    }
    :host:empty {
      display: none;
    }
    h2,
    p {
      margin: 0;
    }
    section:not([hidden]) {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
    .change {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 var(--s4);
    }
    .change p {
      flex-basis: 100%;
      overflow-wrap: anywhere;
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
  readonly files = input.required<PageFiles>();
  readonly #injector = inject(Injector);
  protected readonly path = contentPath;
  protected readonly size = sizeText;
  protected readonly asking = linkedSignal({ source: () => this.files().chosen()?.id, computation: () => false });

  protected readonly problem = computed(() => {
    const now = this.files().store().state();
    return now.kind === 'failed' ? now.problem : '';
  });

  protected hide(): void {
    this.files().toggle();
    focusFiles(this.#injector, 'toggle');
  }

  protected pick(event: Event): void {
    this.files().pick((event.target as HTMLSelectElement).value);
  }

  protected ask(asking: boolean): void {
    this.asking.set(asking);
    focusFiles(this.#injector, asking ? 'keep' : 'remove');
  }

  protected add(file: File): void {
    void this.files()
      .add(file)
      .then(() => focusFiles(this.#injector, 'attach'));
  }

  protected remove(file: AttachedFile): void {
    void this.files()
      .store()
      .remove(file)
      .then(() => {
        this.asking.set(false);
        focusFiles(this.#injector, 'attach', 'toggle');
      });
  }
}
