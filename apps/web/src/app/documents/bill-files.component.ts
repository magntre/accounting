import { Component, input } from '@angular/core';
import { FilePanelComponent } from './file-panel.component.ts';
import { pageFiles } from './files-parts.ts';

@Component({
  selector: 'app-bill-files',
  imports: [FilePanelComponent],
  template: `<app-file-panel [files]="files" />`,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class BillFilesComponent {
  readonly id = input.required<string>();
  protected readonly files = pageFiles('draft', () => this.id());
}
