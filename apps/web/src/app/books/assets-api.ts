import { routes, type FixedAsset, type FixedAssets, type FixedAssetsImported, type NewFixedAsset } from '../../../../../libs/api/src/routes.ts';
import type { Api } from '../api.ts';
import { badAnswer } from '../../../../../libs/web/src/api.ts';

export async function fixedAssets(api: Api): Promise<readonly FixedAsset[]> {
  const body = (await api.get(`/${routes.assets}`)) as Partial<FixedAssets> | undefined;
  if (!Array.isArray(body?.assets)) throw badAnswer();
  return body.assets;
}

export async function addFixedAsset(api: Api, asset: NewFixedAsset): Promise<void> {
  await api.post(`/${routes.assets}`, asset);
}

export async function importFixedAssets(api: Api, file: Blob, dryRun: boolean): Promise<FixedAssetsImported> {
  const body = (await api.postCsv(`/${routes.assetsImport}${dryRun ? '?dryRun=true' : ''}`, file)) as Partial<FixedAssetsImported> | undefined;
  if (!Number.isSafeInteger(body?.added)) throw badAnswer();
  return body as FixedAssetsImported;
}

export async function removeFixedAsset(api: Api, id: string): Promise<void> {
  await api.post(`/${routes.assetRemovals}`, { id });
}
