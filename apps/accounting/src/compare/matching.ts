import type { CompareMatching } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import { books } from '../reports/reports.ts';
import { judgeCompareMapping } from './mapping.ts';
import { unknownCodes } from './trial-balance.ts';
import { placedEverywhere } from '../reports/imported.ts';
import type { PlacedAccount } from '../reports/profit-and-loss.ts';

export async function savedMatching(database: Database, tenant: string): Promise<CompareMatching | null> {
  const { rows } = await database.withTenant(tenant, (client) =>
    client.query<{ matching: CompareMatching }>('SELECT matching FROM compare_matchings WHERE tenant_id = $1', [tenant]),
  );
  return rows[0]?.matching ?? null;
}

export async function saveMatching(database: Database, tenant: string, user: string, given: unknown, date: string): Promise<CompareMatching | Refused> {
  const written = JSON.stringify(given);
  const mapping = judgeCompareMapping(written);
  if ('refused' in mapping) return mapping;
  const found = await books<PlacedAccount>(database, tenant, date);
  if ('refused' in found) return found;
  const unknown = unknownCodes(placedEverywhere(found.chart), mapping);
  if (unknown) return unknown;
  await database.withTenant(tenant, (client) =>
    client.query(
      `INSERT INTO compare_matchings (tenant_id, matching, user_id) VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id) DO UPDATE SET matching = excluded.matching, user_id = excluded.user_id`,
      [tenant, written, user],
    ),
  );
  return given as CompareMatching;
}
