import type { FileRow } from '../bank/file-columns.ts';
import type { Draft } from './compare-matching.ts';

export type Chosen = { readonly file: File; readonly text: string; readonly rows: readonly FileRow[] };

export type Kept = { readonly chosen: Chosen; readonly draft: Draft; readonly date: string };

const kept = new WeakMap<object, Kept>();

export const keptFor = (session: object | null): Kept | undefined => (session ? kept.get(session) : undefined);

export function keep(session: object | null, comparison: Kept | null): void {
  if (!session) return;
  if (comparison) kept.set(session, comparison);
  else kept.delete(session);
}
