import { signal } from '@angular/core';
import { maxUploadBytes } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { attach, lineFiles, takeOff, type AttachedFile, type LineFiles } from './line-files-api.ts';

export type LineFilesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly problem: string }
  | ({ readonly kind: 'ready'; readonly said: string; readonly problem: string; readonly busy: '' | 'attaching' | 'removing' } & LineFiles);

const readable: readonly string[] = ['application/pdf', 'image/jpeg', 'image/png'];
const refusals: Readonly<Record<string, string>> = {
  file_type: 'This is not a PDF, JPEG or PNG file.',
  unsupported_media_type: 'This is not a PDF, JPEG or PNG file.',
  file_empty: 'The file is empty.',
  file_quota: 'There is no room left for files. Ask whoever runs this system for more.',
  too_large: 'The file is over 20 MB.',
};

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export function unfit(file: Pick<File, 'type' | 'size'>): string {
  if (!readable.includes(file.type)) return refusals['file_type']!;
  if (!file.size) return refusals['file_empty']!;
  return file.size > maxUploadBytes ? refusals['too_large']! : '';
}

function refusal(error: ApiError): string {
  if (error.status === 403) return 'You do not have permission to change the files on a line. An administrator can give it.';
  if (error.status === 404) return 'That line or file is no longer there.';
  if (error.status === 429) return 'Other files are being attached. Try again in a moment.';
  const known = [error.code, ...error.details.map(({ code }) => code)].find((code) => Object.hasOwn(refusals, code));
  if (known) return refusals[known]!;
  const outcome = error.retryable || error.status < 400 ? 'We could not tell whether that was done. The list shows what is on the line.' : 'That was refused. Nothing was changed.';
  return `${outcome}${error.requestId ? ` Reference: ${error.requestId}` : ''}`;
}

export class LineFilesStore {
  readonly #api: Api;
  readonly #line: string;
  readonly #state = signal<LineFilesState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, line: string) {
    this.#api = api;
    this.#line = line;
  }

  async load(said = '', problem = ''): Promise<void> {
    if (this.#state().kind === 'failed') this.#state.set({ kind: 'loading' });
    try {
      const found = await lineFiles(this.#api, this.#line);
      this.#state.set({ kind: 'ready', ...found, said, problem, busy: '' });
    } catch (error) {
      failure(error);
      this.#state.set({ kind: 'failed', problem });
    }
  }

  async add(file: File): Promise<void> {
    const problem = unfit(file);
    await this.#change('attaching', problem, `Attached: ${file.name}.`, () => attach(this.#api, this.#line, file));
  }

  async remove({ id, name }: AttachedFile): Promise<void> {
    await this.#change('removing', '', `Taken off the line: ${name}.`, () => takeOff(this.#api, this.#line, id));
  }

  async #change(busy: 'attaching' | 'removing', problem: string, said: string, send: () => Promise<void>): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return;
    if (problem) return this.#state.set({ ...now, said: '', problem });
    this.#state.set({ ...now, said: '', problem: '', busy });
    try {
      await send();
    } catch (error) {
      return this.load('', refusal(failure(error)));
    }
    await this.load(said);
  }
}
