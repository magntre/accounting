import { Component, inject, Injector, input } from '@angular/core';
import { ChooseFileComponent, FilesNewsComponent, focusFiles } from './files-parts.ts';
import type { PageFiles } from './file-panel.ts';

@Component({
  selector: 'app-files-link',
  imports: [ChooseFileComponent, FilesNewsComponent],
  template: `
    @if (files().may().read && files().ready(); as now) {
      @if (now.files.length && !files().open()) {
        <button type="button" class="quiet" data-files="toggle" aria-controls="file-shown" aria-expanded="false" (click)="show()">Show {{ now.files.length === 1 ? 'file' : 'files (' + now.files.length + ')' }}</button>
      } @else if (!now.files.length && files().may().add) {
        <app-choose-file [busy]="!!now.busy" (chosen)="add($event)" />
      }
      @if (!now.files.length || !files().open()) {
        <app-files-news [files]="files()" />
      }
    }
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class FilesLinkComponent {
  readonly files = input.required<PageFiles>();
  readonly #injector = inject(Injector);

  protected show(): void {
    this.files().toggle();
    focusFiles(this.#injector, 'toggle');
  }

  protected add(file: File): void {
    void this.files()
      .add(file)
      .then(() => focusFiles(this.#injector, 'attach'));
  }
}
