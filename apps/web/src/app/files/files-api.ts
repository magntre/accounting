import { fileNameHeader, routes, type AttachedFile, type LineFiles } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { isCount } from '../books/books-api.ts';

export type { AttachedFile, LineFiles };

const onPlace = (route: string, id: string) => `/${route.replace(/:line|:id/, encodeURIComponent(id))}`;

export const contentPath = (id: string) => `/${routes.fileContent.replace(':id', encodeURIComponent(id))}`;

export const sizeText = (bytes: number) => (bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

export async function filesAt(api: Api, route: string, id: string): Promise<LineFiles> {
  const body = (await api.get(onPlace(route, id))) as Partial<LineFiles> | undefined;
  const listed = Array.isArray(body?.files) && body.files.every((file) => typeof file?.id === 'string' && typeof file.name === 'string' && typeof file.type === 'string' && isCount(file.bytes));
  if (!listed || typeof body.storage?.nearlyFull !== 'boolean') throw badAnswer();
  return body as LineFiles;
}

export async function attach(api: Api, route: string, id: string, file: File): Promise<string> {
  const added = (await api.postFile(onPlace(route, id), file, fileNameHeader)) as { id?: unknown } | undefined;
  return typeof added?.id === 'string' ? added.id : '';
}

export async function takeOff(api: Api, route: string, id: string, file: string): Promise<void> {
  await api.post(onPlace(route, id).replace(':file', encodeURIComponent(file)), {});
}
