import { Component, computed, inject, Injector, input, output, viewChild } from '@angular/core';
import type { WaitingReceipt } from '../../../../../libs/api/src/routes.ts';
import { FilePanelComponent } from '../documents/file-panel.component.ts';
import { ChooseFileComponent, FilesNewsComponent, focusFiles, pageFiles } from '../documents/files-parts.ts';
import { SESSION } from '../services.ts';
import { WaitingReceiptsComponent } from './waiting-receipts.component.ts';

@Component({
  selector: 'app-line-files',
  imports: [ChooseFileComponent, FilePanelComponent, FilesNewsComponent, WaitingReceiptsComponent],
  host: { '[class.beside]': '(!!files.chosen() && files.open() && !files.listed()) || !!waiting()?.shown()' },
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
        @if (files.may().add && writesDrafts()) {
          <app-waiting-receipts [line]="line()" [date]="date()" (used)="used($event)" />
        }
      }
      <app-file-panel [files]="files" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s2) var(--s4);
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
  readonly date = input.required<string>();
  readonly attached = output<void>();
  protected readonly waiting = viewChild(WaitingReceiptsComponent);
  readonly #injector = inject(Injector);
  protected readonly files = pageFiles('line', () => this.line());

  readonly #session = inject(SESSION);
  protected readonly writesDrafts = computed(() => {
    const now = this.#session.state();
    return now.kind === 'signed-in' && !!now.session.permissions?.includes('purchases.drafts.write');
  });

  protected async used({ file, name }: WaitingReceipt): Promise<void> {
    const store = this.files.store();
    await store.load(`Attached: ${name}.`);
    if (store !== this.files.store()) return;
    this.files.picked.set(file);
    this.files.reveal();
    focusFiles(this.#injector, 'attach', 'toggle');
    this.attached.emit();
  }

  protected show(): void {
    this.files.toggle();
    focusFiles(this.#injector, 'toggle');
  }

  protected add(file: File): void {
    void this.files.add(file).then((added) => {
      focusFiles(this.#injector, 'attach');
      if (added) this.attached.emit();
    });
  }
}
