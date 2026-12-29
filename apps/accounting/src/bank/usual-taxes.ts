import type { PoolClient } from 'pg';
import type { UsualTax } from '../../../../libs/api/src/routes.ts';
import type { Country } from '../countries/country.ts';
import { lineHistory, nameOnly } from '../reports/lines.ts';

export type Uncoded = { code: string; name: string; type: string; reportLine: string; added: boolean; lineSet: boolean };

export function usualByAccount({ reportLines, usualTaxes }: Country, uncoded: readonly Uncoded[], moneyIn: boolean): Map<string, UsualTax> {
  const usual = new Map<string, UsualTax>();
  for (const { code, name, type, reportLine, added, lineSet } of uncoded) {
    const found = usualTaxes[reportLine];
    if (!found || (found.paidOnly && moneyIn) || nameOnly({ name, type, reportLine, added, lineSet }, reportLines)) continue;
    usual.set(code, { tax: found.tax, of: found.of });
  }
  return usual;
}

export async function usualTaxesFor(client: PoolClient, tenant: string, country: Country, moneyIn: boolean): Promise<Map<string, UsualTax>> {
  const { rows } = await client.query<Uncoded>(
    `SELECT a.code, a.name, a.type, a.report_line AS "reportLine",
       coalesce(h.added, false) AS added, coalesce(h."lineSet", false) AS "lineSet"
     FROM accounts a
     LEFT JOIN (${lineHistory}) h ON h.subject = a.id
     WHERE a.tenant_id = $1 AND a.role IS NULL AND a.report_line = ANY($2)
       AND NOT EXISTS (SELECT FROM posting_lines l
         JOIN bank_matches m ON m.tenant_id = l.tenant_id AND m.posting_id = l.posting_id AND m.released_at IS NULL
         WHERE l.tenant_id = a.tenant_id AND l.account_id = a.id)`,
    [tenant, Object.keys(country.usualTaxes)],
  );
  return usualByAccount(country, rows, moneyIn);
}
