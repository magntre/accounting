import type { ClientBase } from 'pg';
import type { Day, TaxSettings } from '../countries/tax.ts';

export type Stored = Omit<TaxSettings, 'balanceMonth'> & { startsOn: Day };

export const sameCycle = (one: Pick<Stored, 'filingMonths' | 'cycleEndMonth'>, other: Pick<Stored, 'filingMonths' | 'cycleEndMonth'>) =>
  one.filingMonths === other.filingMonths && (one.cycleEndMonth - other.cycleEndMonth) % one.filingMonths === 0;

const sameAs = (one: Stored, other: Stored | undefined) =>
  !!other && one.basis === other.basis && one.rounding === other.rounding && sameCycle(one, other);

export async function storedSettings(client: ClientBase, tenant: string, country: string): Promise<{ id?: string; history: Stored[] }> {
  const { rows } = await client.query<Stored & { id: string }>(
    `SELECT r.id, s.starts_on::text AS "startsOn", true AS registered, s.basis, s.filing_months AS "filingMonths",
       s.cycle_end_month AS "cycleEndMonth", s.rounding
     FROM tax_registrations r JOIN tax_settings s ON s.tenant_id = r.tenant_id AND s.registration_id = r.id
     WHERE r.tenant_id = $1 AND r.country = $2 AND NOT EXISTS (SELECT FROM tax_settings n
       WHERE n.tenant_id = s.tenant_id AND n.registration_id = s.registration_id AND n.starts_on = s.starts_on AND n.seq > s.seq)
     ORDER BY s.starts_on`,
    [tenant, country],
  );
  const history = rows.map(({ id, ...stored }) => stored);
  return { id: rows[0]?.id, history: history.filter((stored, at) => !sameAs(stored, history[at - 1])) };
}

export async function addSetting(client: ClientBase, tenant: string, id: string, next: Stored): Promise<void> {
  await client.query(
    `INSERT INTO tax_settings (tenant_id, registration_id, starts_on, basis, filing_months, cycle_end_month, rounding, seq)
     SELECT $1, $2, day, $4, $5, $6, $7, coalesce((SELECT max(seq) + 1 FROM tax_settings
       WHERE tenant_id = $1 AND registration_id = $2 AND starts_on = day), 0)
     FROM (SELECT $3::date AS day UNION SELECT starts_on FROM tax_settings
       WHERE tenant_id = $1 AND registration_id = $2 AND starts_on >= $3) days`,
    [tenant, id, next.startsOn, next.basis, next.filingMonths, next.cycleEndMonth, next.rounding],
  );
}

export async function startsSetting(client: ClientBase, tenant: string, id: string, day: Day): Promise<boolean> {
  const { rows } = await client.query('SELECT 1 FROM tax_settings WHERE tenant_id = $1 AND registration_id = $2 AND starts_on = $3 LIMIT 1', [tenant, id, day]);
  return rows.length > 0;
}
