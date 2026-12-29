import { afterNextRender, Component, effect, inject, Injector, input, output, untracked } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import { API, SESSION } from '../services.ts';
import { PageFiles, type FilesOf } from './file-panel.ts';
import { SayDirective } from '../../../../../libs/web/src/say.directive.ts';

export function pageFiles(of: FilesOf, id: () => string): PageFiles {
  const session = inject(SESSION);
  const reader = () => {
    const now = session.state();
    return now.kind === 'signed-in' ? now.session : undefined;
  };
  const files = new PageFiles(inject(API), of, id, reader, () => localStorage);
  effect(() => {
    const store = files.store();
    if (files.may().read) untracked(() => void store.load());
  });
  return files;
}

export function focusFiles(injector: Injector, ...wanted: readonly ('toggle' | 'attach' | 'remove' | 'keep' | 'back')[]): void {
  afterNextRender(() => {
    if (document.activeElement !== document.body && !document.activeElement?.hasAttribute('data-files')) return;
    for (const name of wanted) {
      const found = document.querySelector<HTMLElement>(`[data-files="${name}"]`);
      if (found) return found.focus();
    }
  }, { injector });
}

@Component({
  selector: 'app-choose-file',
  template: `
    <button type="button" class="quiet" data-files="attach" title="PDF, JPEG or PNG" [disabled]="busy()" (click)="input.click()">Attach a file</button>
    <input #input type="file" hidden accept="application/pdf,image/jpeg,image/png" (change)="take($event)" />
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class ChooseFileComponent {
  readonly busy = input(false);
  readonly chosen = output<File>();

  protected take(event: Event): void {
    const from = event.target as HTMLInputElement;
    const file = from.files?.[0];
    from.value = '';
    if (file) this.chosen.emit(file);
  }
}

@Component({
  selector: 'app-files-news',
  imports: [NoticeComponent, SayDirective],
  template: `
    @if (files().may().add && files().ready()?.storage?.nearlyFull) {
      <p class="muted">The room for files is nearly full.</p>
    }
    <p class="muted" appSay>{{ files().ready()?.busy === 'attaching' ? 'Attaching…' : files().ready()?.said }}</p>
    @if (files().may().keep && files().ready()?.off) {
      <p><button type="button" data-files="back" [disabled]="!!files().ready()?.busy" (click)="keep()">Keep it as a waiting receipt</button></p>
    }
    @if (files().ready()?.problem; as problem) {
      <app-notice wrong>{{ problem }}</app-notice>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    p,
    app-notice {
      flex-basis: 100%;
      margin: 0;
    }
    p:empty {
      position: absolute;
    }
  `,
})
export class FilesNewsComponent {
  readonly files = input.required<PageFiles>();
  readonly #injector = inject(Injector);

  protected keep(): void {
    void this.files()
      .store()
      .keep()
      .then(() => focusFiles(this.#injector, 'back', 'attach'));
  }
}
