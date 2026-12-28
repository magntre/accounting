import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { contentPath } from '../files/files-api.ts';
import { framePdf, isImage } from './file-panel.ts';

@Component({
  selector: 'app-file-view',
  template: `
    @if (framed(); as address) {
      <iframe [src]="address" [title]="file().name"></iframe>
    } @else if (framed() === null) {
      <p class="muted">Loading the PDF…</p>
    } @else if (!image(file())) {
      <p class="muted">A PDF is not previewed here. Download it to read it.</p>
    } @else if (broken() === file().id) {
      <p class="muted">This picture cannot be previewed. Download it to look at it.</p>
    } @else {
      <img [src]="path(file().id)" [alt]="file().name" loading="lazy" (error)="broken.set(file().id)" />
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    p {
      margin: 0;
    }
    img {
      max-width: 100%;
      height: auto;
      align-self: flex-start;
      border: 1px solid var(--line);
    }
    iframe {
      width: 100%;
      height: 36rem;
      border: 1px solid var(--line);
    }
  `,
})
export class FileViewComponent {
  readonly file = input.required<{ readonly id: string; readonly name: string; readonly type: string }>();
  protected readonly path = contentPath;
  protected readonly image = isImage;
  protected readonly broken = signal('');
  protected readonly framed = signal<SafeResourceUrl | null | undefined>(undefined);
  readonly #trust = inject(DomSanitizer);
  readonly #pdf = computed(() => {
    const { id, type } = this.file();
    return navigator.pdfViewerEnabled && type === 'application/pdf' ? id : undefined;
  });

  constructor() {
    effect((onCleanup) => {
      const id = this.#pdf();
      if (!id) return;
      onCleanup(
        framePdf((path, signal) => fetch(path, { signal }), contentPath(id), (address) =>
          this.framed.set(address && this.#trust.bypassSecurityTrustResourceUrl(address)),
        ),
      );
    });
  }
}
