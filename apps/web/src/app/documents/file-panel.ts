import { routes } from '../../../../../libs/api/src/routes.ts';
import { filesAt, type AttachedFile } from '../bank/line-files-api.ts';
import type { Api } from '../api.ts';

export type FilesOf = 'sales' | 'purchases' | 'draft';

const lists: Record<FilesOf, string> = { sales: routes.salesInvoiceFiles, purchases: routes.purchaseBillFiles, draft: routes.purchaseDraftFiles };

export const documentFiles = async (api: Api, of: FilesOf, id: string) => (await filesAt(api, lists[of], id)).files;

export const isImage = ({ type }: AttachedFile) => type === 'image/jpeg' || type === 'image/png';

const key = (person: string) => `accounting.files-panel:${person}`;

export function rememberedOpen(store: () => Storage, person: string): boolean {
  try {
    return store().getItem(key(person)) !== 'closed';
  } catch {
    return true;
  }
}

export function rememberOpen(store: () => Storage, person: string, open: boolean): void {
  try {
    store().setItem(key(person), open ? 'open' : 'closed');
  } catch {
    return;
  }
}
