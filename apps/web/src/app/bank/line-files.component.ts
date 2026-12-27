import { Component, inject, Injector, input } from '@angular/core';
import { FilePanelComponent } from '../documents/file-panel.component.ts';
import { ChooseFileComponent, FilesNewsComponent, focusFiles, pageFiles } from '../documents/files-parts.ts';

@Component({
  selector: 'app-line-files',
  imports: [ChooseFileComponent, FilePanelComponent, FilesNewsComponent],
  host: { '[class.beside]': '!!files.chosen() && files.open()' },
  template: `
    @if (files.may().read) {
      @if (files.chosen()) {
        @if (!files.open()) {
          <button type="button" class="quiet" data-files="toggle" (click)="show()">Show {{ files.ready()!.files.length === 1 ? 'file' : 'files (' + files.ready()!.files.length + ')' }}</button>
        }
      } @else if (files.store().state().kind === 'loading') {
        <p class="muted" role="status">Loading files…</p>
      } @else if (files.ready(); as now) {
        @if (files.may().add) {
          <app-choose-file [busy]="!!now.busy" (chosen)="add($event)" />
        }
        <app-files-news [files]="files" />
      }
      <app-file-panel [files]="files" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 var(--s4);
      flex: 1 1 100%;
      min-width: 0;
    }
    :host.beside {
      flex: 2 1 22rem;
    }
    app-file-panel {
      flex-basis: 100%;
    }
  `,
})
export class LineFilesComponent {
  readonly line = input.required<string>();
  readonly #injector = inject(Injector);
  protected readonly files = pageFiles('line', () => this.line());

  protected show(): void {
    this.files.toggle();
    focusFiles(this.#injector, 'toggle');
  }

  protected add(file: File): void {
    void this.files.add(file).then(() => focusFiles(this.#injector, 'attach'));
  }
}
