import { fileNameHeader, routes, type AttachedFile, type LineFiles } from '../../../../../libs/api/src/routes.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { isCount } from '../books/books-api.ts';

export type { AttachedFile, LineFiles };

const onLine = (route: string, line: string) => `/${route.replace(':line', encodeURIComponent(line))}`;

export const contentPath = (id: string) => `/${routes.fileContent.replace(':id', encodeURIComponent(id))}`;

export async function lineFiles(api: Api, line: string): Promise<LineFiles> {
  const body = (await api.get(onLine(routes.bankLineFiles, line))) as Partial<LineFiles> | undefined;
  const listed = Array.isArray(body?.files) && body.files.every((file) => typeof file?.id === 'string' && typeof file.name === 'string' && isCount(file.bytes));
  if (!listed || typeof body.storage?.nearlyFull !== 'boolean') throw badAnswer();
  return body as LineFiles;
}

export async function attach(api: Api, line: string, file: File): Promise<void> {
  await api.postFile(onLine(routes.bankLineFiles, line), file, fileNameHeader);
}

export async function takeOff(api: Api, line: string, id: string): Promise<void> {
  await api.post(onLine(routes.bankLineFileRemove, line).replace(':file', encodeURIComponent(id)), {});
}
