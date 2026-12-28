import { signal } from '@angular/core';
import { maxUploadBytes } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { attach, filesAt, takeOff, type AttachedFile, type LineFiles } from './files-api.ts';

export type Holder = { readonly list: string; readonly remove: string; readonly keep?: string; readonly id: string; readonly noun: 'line' | 'bill' | 'invoice' | 'draft' };

export type FilesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly problem: string }
  | ({ readonly kind: 'ready'; readonly said: string; readonly problem: string; readonly busy: '' | 'attaching' | 'removing' | 'keeping'; readonly off: string } & LineFiles);

const readable: readonly string[] = ['application/pdf', 'image/jpeg', 'image/png'];
const refusals: Readonly<Record<string, string>> = {
  file_type: 'This is not a PDF, JPEG or PNG file.',
  unsupported_media_type: 'This is not a PDF, JPEG or PNG file.',
  file_empty: 'The file is empty.',
  file_quota: 'There is no room left for files. Ask the person who runs the server for more.',
  too_large: 'The file is over 20 MB.',
};

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

const heic = /\.hei[cf]$|^image\/hei[cf]/i;
const heicWords = 'Save it as a JPEG and add that. If your phone takes photos this way, choosing Most Compatible under its camera formats takes them as JPEG from then on.';

export function unfit(file: Pick<File, 'name' | 'type' | 'size'>): string {
  if (!readable.includes(file.type)) return heic.test(file.name) || heic.test(file.type) ? `${refusals['file_type']!} ${heicWords}` : refusals['file_type']!;
  if (!file.size) return refusals['file_empty']!;
  return file.size > maxUploadBytes ? refusals['too_large']! : '';
}

export function refusal(error: ApiError, noun: Holder['noun']): string {
  if (error.status === 403) return `You do not have permission to change the files on ${noun === 'invoice' ? 'an' : 'a'} ${noun}. Ask an owner of the books.`;
  if (error.status === 404) return `That ${noun} or file is no longer there.`;
  if (error.status === 429) return 'Other files are being attached. Try again in a moment.';
  const known = [error.code, ...error.details.map(({ code }) => code)].find((code) => Object.hasOwn(refusals, code));
  if (known) return refusals[known]!;
  const outcome = error.retryable || error.status < 400 ? `We could not tell whether that was done. The list shows what is on the ${noun}.` : 'That was refused. Nothing was changed.';
  return `${outcome}${error.requestId ? ` Reference: ${error.requestId}` : ''}`;
}

const onAnother = 'This file is on a draft or another record already, so it was not made a waiting receipt.';

export class FilesStore {
  readonly #api: Api;
  readonly #holder: Holder;
  readonly #state = signal<FilesState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, holder: Holder) {
    this.#api = api;
    this.#holder = holder;
  }

  async load(said = '', problem = '', off = ''): Promise<void> {
    if (this.#state().kind === 'failed') this.#state.set({ kind: 'loading' });
    try {
      const found = await filesAt(this.#api, this.#holder.list, this.#holder.id);
      this.#state.set({ kind: 'ready', ...found, said, problem, off, busy: '' });
    } catch (error) {
      failure(error);
      this.#state.set({ kind: 'failed', problem: problem || said });
    }
  }

  hush(): void {
    this.#state.update((now) => (now.kind === 'ready' ? { ...now, said: '', off: '' } : now));
  }

  async add(file: File): Promise<string | undefined> {
    const { list, id } = this.#holder;
    let added: string | undefined;
    await this.#change('attaching', unfit(file), `Attached: ${file.name}.`, async () => {
      added = await attach(this.#api, list, id, file);
    });
    const now = this.#state();
    const kept = now.kind === 'ready' && now.files.find((each) => each.id === added);
    if (kept && kept.name !== file.name) this.#state.set({ ...now, said: `Attached: ${kept.name}. The books already held this file under that name.` });
    return added;
  }

  async remove({ id: file, name }: AttachedFile): Promise<void> {
    const { remove, keep, id, noun } = this.#holder;
    await this.#change('removing', '', `Taken off the ${noun}: ${name}.`, () => takeOff(this.#api, remove, id, file), keep ? file : '');
  }

  async keep(): Promise<void> {
    const now = this.#state();
    const { keep, id, noun } = this.#holder;
    if (!keep || now.kind !== 'ready' || now.busy || !now.off) return;
    this.#state.set({ ...now, said: '', problem: '', busy: 'keeping' });
    const route = keep.replace(':line', encodeURIComponent(id)).replace(':file', encodeURIComponent(now.off));
    try {
      await this.#api.post(`/${route}`, {});
    } catch (error) {
      const refused = failure(error);
      return refused.status === 409 ? this.load('', onAnother) : this.load('', refusal(refused, noun), now.off);
    }
    await this.load('Kept as a waiting receipt.');
  }

  async #change(busy: 'attaching' | 'removing', problem: string, said: string, send: () => Promise<void>, off = ''): Promise<void> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return;
    if (problem) return this.#state.set({ ...now, said: '', problem });
    this.#state.set({ ...now, said: '', problem: '', off: '', busy });
    try {
      await send();
    } catch (error) {
      return this.load('', refusal(failure(error), this.#holder.noun));
    }
    await this.load(said, '', off);
  }
}
