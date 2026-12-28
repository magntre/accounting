import { randomUUID } from 'node:crypto';
import type { StarterAdded } from '../../../../libs/api/src/routes.ts';
import { countries } from '../countries/countries.ts';
import type { StarterKind } from '../countries/starter.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { lockPostings } from './opening-balances.ts';

export const isStarterKind = (kind: unknown): kind is StarterKind => kind === 'sole' || kind === 'company';

export async function addStarterChart(
  database: Database,
  tenant: string,
  kind: StarterKind,
  { by, dryRun = false }: { by: Actor; dryRun?: boolean },
): Promise<StarterAdded | Refused> {
  return database.withTenant(tenant, async (client) => {
    if (!dryRun) await lockPostings(client, tenant);
    const { rows: books } = await client.query<{ country: string }>('SELECT country FROM books WHERE tenant_id = $1', [tenant]);
    const chart = countries.find(({ code }) => code === books.at(0)?.country)?.starterCharts[kind];
    if (!chart) return refused({ code: 'no_books', message: 'the books are not set up' });
    const { rows: held } = await client.query(
      `SELECT 1 FROM accounts WHERE tenant_id = $1 AND role IS DISTINCT FROM 'opening_balances' LIMIT 1`,
      [tenant],
    );
    if (held.length) return refused({ code: 'chart_exists', message: 'a ready-made chart is only for books that have no accounts yet' });
    if (!dryRun) {
      for (const { code, name, type, role, reportLine } of chart) {
        await client.query(
          'INSERT INTO accounts (tenant_id, id, code, name, type, role, report_line) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [tenant, randomUUID(), code, name, type, role, reportLine],
        );
      }
      await record(client, { tenant, at: new Date(), by, action: 'chart_imported', reason: `starter_${kind}` });
    }
    return { accounts: chart.map(({ code, name, type }) => ({ code, name, type })) };
  });
}
