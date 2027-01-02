import type { PoolClient } from 'pg';
import type { EarlierCoding, EarlierPart } from '../../../../libs/api/src/routes.ts';

export type BookedLine = { code: string; name: string; role: string | null; side: 'debit' | 'credit'; amount: string; currency: string };
export type BookedRow = { position: number; direction: string; code: string; reason: string | null; supplyInfo: string | null; tax: string; gross: string };
export type BookedDocument = { position: number; id: string; kind: string; number: string; currency: string; amount: string };
export type Booked = {
  amount: string;
  currency: string;
  home: string;
  lines: BookedLine[];
  rows: BookedRow[];
  documents: BookedDocument[];
  transfer?: { code: string; name: string; answers: string | null };
};

const settles = ['receivable', 'payable'];
const dueRoles = ['tax', 'tax_pending'];
const exchange = ['fx_clearing', 'fx_result'];

export function partsBooked({ amount, currency, home, lines, rows, documents, transfer }: Booked): EarlierPart[] | undefined {
  if (documents.some((document) => document.currency !== home || currency !== home)) return undefined;
  if (rows.some(({ tax, gross }) => tax === gross)) return undefined;
  if (transfer && currency !== home) return undefined;
  if (lines.some(({ role, currency: of }) => role === 'gateway_clearing' && of !== home)) return undefined;
  const own = lines.slice(1).filter(({ role, currency: of }) => of === home && !exchange.includes(role ?? ''));
  const parts: EarlierPart[] = [];
  let total = 0n;
  while (own.length) {
    const { code, name, role, side, amount: booked } = own.shift()!;
    const position = parts.length + 1;
    if (settles.includes(role ?? '')) {
      const document = documents.find((each) => each.position === position);
      if (!document) return undefined;
      const value = document.kind === 'invoice' ? BigInt(document.amount) : -BigInt(document.amount);
      parts.push({ document: document.id, kind: document.kind, number: document.number, amount: String(value) });
      total += value;
      while (dueRoles.includes(own[0]?.role ?? '')) own.shift();
      continue;
    }
    const row = rows.find((each) => each.position === position);
    if (row && row.tax !== '0') own.shift();
    const gross = row && (row.direction === 'purchase' ? -BigInt(row.gross) : BigInt(row.gross));
    const value = gross ?? (currency === home ? (side === 'credit' ? BigInt(booked) : -BigInt(booked)) : BigInt(amount));
    total += value;
    if (transfer && role === 'transfers') {
      parts.push({ transfer: transfer.code, name: transfer.name, amount: String(value), ...(transfer.answers && { other: transfer.answers }) });
      continue;
    }
    parts.push({
      account: code,
      name,
      amount: String(value),
      ...(row && { tax: row.code }),
      ...(row?.reason && { reason: row.reason }),
      ...(row?.supplyInfo && { supplyInfo: row.supplyInfo }),
    });
  }
  return total === BigInt(amount) ? parts : undefined;
}

type Found = {
  match: string;
  posting: string;
  bank: string;
  amount: string;
  currency: string;
  home: string;
  refused: boolean;
  refusal: string | null;
  at: Date;
  payee: string | null;
  note: string | null;
  held: boolean;
};

export async function earlierCoding(client: PoolClient, tenant: string, line: string): Promise<EarlierCoding | undefined> {
  const { rows } = await client.query<Found>(
    `SELECT m.id AS match, p.id AS posting, b.account_id AS bank, v.amount::text AS amount, v.currency, k.home_currency AS home,
       p.state = 'refused' AS refused, p.refusal, p.updated_at AS at, m.contact_name AS payee, m.note,
       EXISTS (SELECT FROM money_held h WHERE h.tenant_id = m.tenant_id AND h.match_id = m.id)
         OR EXISTS (SELECT FROM money_held_use u WHERE u.tenant_id = m.tenant_id AND u.match_id = m.id) AS held
     FROM bank_matches m
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     JOIN bank_line_versions v ON v.tenant_id = m.tenant_id AND v.line_id = m.line_id AND v.number = m.line_version
     JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
     JOIN books k ON k.tenant_id = m.tenant_id
     WHERE m.tenant_id = $1 AND m.line_id = $2 AND p.kind = 'bank'
       AND (p.state = 'refused' OR EXISTS (SELECT FROM postings r WHERE r.tenant_id = p.tenant_id
         AND r.reverses_posting_id = p.id AND r.state = 'booked'))
       AND NOT EXISTS (SELECT FROM bank_matches n JOIN postings q ON q.tenant_id = n.tenant_id AND q.id = n.posting_id
         WHERE n.tenant_id = m.tenant_id AND n.line_id = m.line_id AND q.created_at > p.created_at)
     ORDER BY p.created_at DESC, p.id DESC LIMIT 1`,
    [tenant, line],
  );
  const found = rows.at(0);
  if (!found) return undefined;
  const { match, posting, bank, amount, currency, home, refused, refusal, at, payee, note, held } = found;
  const parts = held ? undefined : partsBooked({ amount, currency, home, ...(await bookedAs(client, tenant, { match, posting, bank })) });
  return { ...(refused && { refused: { at: at.toISOString(), refusal } }), ...(parts && { parts }), payee, note };
}

async function bookedAs(client: PoolClient, tenant: string, { match, posting, bank }: Pick<Found, 'match' | 'posting' | 'bank'>) {
  const lines = await client.query<BookedLine>(
    `SELECT a.code, a.name, a.role, l.side, l.amount::text AS amount, l.currency
     FROM posting_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE l.tenant_id = $1 AND l.posting_id = $2 ORDER BY l.position`,
    [tenant, posting],
  );
  const rows = await client.query<BookedRow>(
    `SELECT position, direction, code, reason, supply_info AS "supplyInfo", tax::text AS tax, gross::text AS gross
     FROM tax_rows WHERE tenant_id = $1 AND match_id = $2`,
    [tenant, match],
  );
  const documents = await client.query<BookedDocument>(
    `SELECT a.position, d.id, d.kind, d.number, d.currency, a.amount::text AS amount
     FROM allocations a JOIN documents d ON d.tenant_id = a.tenant_id AND d.id = a.document_id
     WHERE a.tenant_id = $1 AND a.match_id = $2`,
    [tenant, match],
  );
  const transfer = await client.query<{ code: string; name: string; answers: string | null }>(
    `SELECT a.code, a.name, (SELECT m.line_id FROM bank_matches m
         WHERE m.tenant_id = t.tenant_id AND m.posting_id = t.answers_posting_id LIMIT 1) AS answers
     FROM bank_transfers t
     JOIN bank_accounts b ON b.tenant_id = t.tenant_id AND b.id = t.other_bank_account_id
     JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
     WHERE t.tenant_id = $1 AND t.posting_id = $2 AND b.account_id <> $3`,
    [tenant, posting, bank],
  );
  return { lines: lines.rows, rows: rows.rows, documents: documents.rows, transfer: transfer.rows.at(0) };
}
