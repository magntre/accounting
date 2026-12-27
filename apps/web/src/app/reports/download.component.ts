import { Component, inject, input, linkedSignal, signal } from '@angular/core';
import { NoticeComponent } from '../../../../../libs/web/src/notice.component.ts';
import type { ApiError } from '../api.ts';
import { API } from '../services.ts';
import { downloadProblem } from './download-view.ts';

const patience = 600_000;

@Component({
  selector: 'app-download',
  imports: [NoticeComponent],
  template: `
    <a [href]="href()" [attr.download]="name()" [attr.aria-disabled]="busy()" (click)="save($event)">{{ busy() ? 'Preparing the file…' : label() }}</a>
    @if (problem(); as said) {
      <app-notice wrong>{{ said }}</app-notice>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    app-notice {
      flex-basis: 100%;
    }
  `,
})
export class DownloadComponent {
  readonly href = input.required<string>();
  readonly name = input.required<string>();
  readonly label = input.required<string>();
  protected readonly busy = signal(false);
  protected readonly problem = linkedSignal({ source: () => this.href(), computation: () => '' });
  readonly #api = inject(API);

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    const asked = this.href();
    this.busy.set(true);
    this.problem.set('');
    try {
      const url = URL.createObjectURL(await this.#api.file(asked, patience));
      Object.assign(document.createElement('a'), { href: url, download: this.name() }).click();
      setTimeout(() => URL.revokeObjectURL(url), patience);
    } catch (error) {
      if (asked === this.href()) this.problem.set(downloadProblem(error as ApiError));
    } finally {
      this.busy.set(false);
    }
  }
}
