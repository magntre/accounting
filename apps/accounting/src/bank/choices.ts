import type { PoolClient } from 'pg';
import type { CodingChoices } from '../../../../libs/api/src/routes.ts';
import type { TaxRules, TaxSettings } from '../countries/tax.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import type { Refused } from '../refusal.ts';
import { accountsOf, paidFromBank, payableFromBank, storedLine, taxOn } from './coding.ts';
import { asksSupplyInfo, nameable } from './parts.ts';

type Document = Omit<CodingChoices['documents'][number], 'outstanding'> & { outstanding: string };

const mostDocuments = 200;

async function documentsFor(
  client: PoolClient,
  tenant: string,
  { amount, currency }: { amount: bigint; currency: string },
): Promise<CodingChoices['documents']> {
  if (!amount) return [];
  const [kind, size] = amount > 0n ? ['invoice', amount] : ['bill', -amount];
  const { rows } = await client.query<Document>(
    `SELECT id, kind, number, party, date, outstanding::text AS outstanding FROM (
       SELECT d.id, d.kind, d.number, d.party, d.document_date::text AS date,
         sum(l.gross) - ${paidFromBank} AS outstanding
       FROM documents d JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
       WHERE d.tenant_id = $1 AND d.kind = $2 AND d.currency = $3 AND ${payableFromBank}
       GROUP BY d.tenant_id, d.id) open
     WHERE outstanding > 0
     ORDER BY outstanding <> $4, date, party, number LIMIT $5`,
    [tenant, kind, currency, String(size), mostDocuments],
  );
  return rows.map(({ outstanding, ...document }) => ({ ...document, outstanding: { amount: outstanding, currency } }));
}

export function taxCodes({ codes, labels }: TaxRules, settings: TaxSettings): CodingChoices['taxCodes'] {
  return codes(settings).map(({ code, direction, reasons, taxed }) => ({
    code,
    direction,
    label: labels[code],
    supplyInfo: asksSupplyInfo(direction, taxed),
    reasons: reasons.map((reason) => ({ code: reason, label: labels[reason] })),
  }));
}

export async function codingChoices(database: Database, tenant: string, id: string): Promise<CodingChoices | Refused | undefined> {
  if (!isUuid(id)) return undefined;
  return database.withTenant(tenant, async (client) => {
    const line = await storedLine(client, tenant, id);
    if (!line) return undefined;
    const tax = await taxOn(client, tenant, line.date);
    if ('refused' in tax) return tax;
    const accounts = (await accountsOf(client, tenant)).filter(nameable);
    return {
      registered: tax.settings !== undefined,
      taxCodes: tax.settings ? taxCodes(tax.country.tax, tax.settings) : [],
      accounts: accounts.map(({ code, name, type, role }) => ({ code, name, type, role })),
      documents: await documentsFor(client, tenant, { amount: BigInt(line.amount), currency: line.currency }),
    };
  });
}
