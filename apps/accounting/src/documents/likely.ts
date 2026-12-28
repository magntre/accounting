import type { PoolClient } from 'pg';

import { sameName } from '../invoices/contacts.ts';
import type { Refusal } from '../refusal.ts';
import type { Bill, Stop } from './approval.ts';

type Costed = Pick<Bill, 'party' | 'date' | 'currency'> & { lines: { gross: bigint }[] };

export async function likelyTwice(client: PoolClient, tenant: string, { party, date, currency, lines }: Costed, contact: string | null = null): Promise<Refusal[]> {
  const total = String(lines.reduce((sum, { gross }) => sum + gross, 0n));
  const { rows: coded } = await client.query<{ id: string; on: string }>(
    `SELECT m.line_id AS id, v.line_date::text AS "on"
     FROM bank_accounts a
     JOIN bank_line_versions v ON v.tenant_id = a.tenant_id AND v.bank_account_id = a.id
       AND v.line_date BETWEEN $2::date - 14 AND $2::date + 90
     JOIN bank_matches m ON m.tenant_id = v.tenant_id AND m.line_id = v.line_id AND m.line_version = v.number
       AND m.released_at IS NULL
     WHERE a.tenant_id = $1 AND EXISTS (
       SELECT FROM tax_rows t WHERE t.tenant_id = m.tenant_id AND t.match_id = m.id
         AND t.direction = 'purchase' AND t.currency = $3
       HAVING bool_or(t.gross = $4) OR sum(t.gross) = $4)
     ORDER BY v.line_date, m.line_id LIMIT 100`,
    [tenant, date, currency, total],
  );
  const { rows: bills } = await client.query<{ id: string; number: string; on: string }>(
    `SELECT d.id, d.number, d.document_date::text AS "on" FROM documents d
     WHERE d.tenant_id = $1 AND d.kind = 'bill' AND d.removed_at IS NULL AND d.currency = $3
       AND (d.contact_id = $5 OR ${sameName('d.party')} = ${sameName('$2::text')})
       AND (SELECT sum(l.gross) FROM document_lines l WHERE l.tenant_id = d.tenant_id AND l.document_id = d.id) = $4
     ORDER BY d.document_date, d.id LIMIT 100`,
    [tenant, party, currency, total, contact],
  );
  const found = (code: Stop['code'], value: string, message: string): Stop => ({ code, value, message });
  return [
    ...coded.map(({ id, on }) => found('likely_coded', id, `a bank line of ${on} is coded as a purchase of the same amount`)),
    ...bills.map(({ id, number, on }) => ({
      ...found('likely_bill', id, `the supplier has ${number ? `bill ${number}` : 'a bill with no number,'} of ${on} for the same amount`),
      ...(!number && { on }),
    })),
  ];
}
