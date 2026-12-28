import type { PoolClient } from 'pg';
import type { Comparison, CompareFound, CompareLine, CompareLink, GstComparison } from '../../../../libs/api/src/routes.ts';
import { decimalsOf } from '../money.ts';
import type { Cause } from './causes.ts';
import { returnItem } from '../tax/returns.ts';
import { smallDifference, type ComparedReturn } from './gst-return.ts';
import { otherWayRound, type Compared, type Line } from './trial-balance.ts';

const entries = `
  WITH sent AS (
    SELECT id, CASE kind WHEN 'bill' THEN 'acc:bill/' || id || '/1'
      ELSE 'acc:inv/' || left(encode(sha256(convert_to(source_id, 'UTF8')), 'hex'), 32) || '/1' END AS external_id
    FROM documents WHERE tenant_id = $1)
  SELECT p.id::text AS key, m.line_id AS line, b.bank_account_id AS account, CASE WHEN j.posting_id IS NOT NULL THEN split_part(o.external_id, '/', 2) END AS journal,
    d.id AS document, d.kind
  FROM postings p
  JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = coalesce(p.reverses_posting_id, p.id)
  LEFT JOIN bank_matches m ON m.tenant_id = o.tenant_id AND m.posting_id = o.id AND m.leg = 1
  LEFT JOIN bank_lines b ON b.tenant_id = m.tenant_id AND b.id = m.line_id
  LEFT JOIN journals j ON j.tenant_id = o.tenant_id AND j.posting_id = o.id
  LEFT JOIN credit_notes n ON n.tenant_id = p.tenant_id AND n.posting_id = o.id
  LEFT JOIN sent s ON s.external_id = o.external_id
  LEFT JOIN documents d ON d.tenant_id = p.tenant_id AND d.id = coalesce(n.document_id, s.id)
  WHERE p.tenant_id = $1 AND p.id = ANY($2::uuid[])`;

type Entry = { key: string; line: string | null; account: string | null; journal: string | null; document: string | null; kind: 'invoice' | 'bill' | null };

const keysOf = (causes: Cause[], wanted: Cause['what'][]) =>
  causes.filter(({ what }) => wanted.includes(what)).flatMap(({ found }) => found.flatMap(({ key }) => (key ? [key] : [])));

export async function causeLinks(client: PoolClient, tenant: string, causes: Cause[]): Promise<Map<string, CompareLink>> {
  const links = new Map<string, CompareLink>();
  const booked = keysOf(causes, ['unbooked', 'later']);
  if (booked.length) {
    const { rows } = await client.query<Entry>(entries, [tenant, booked]);
    for (const { key, line, account, journal, document, kind } of rows) {
      if (document) links.set(key, { to: kind!, id: document });
      else if (journal) links.set(key, { to: 'journal', id: journal });
      else if (line) links.set(key, { to: 'line', id: line, account: account! });
    }
  }
  const missing = keysOf(causes, ['missing']);
  if (missing.length) {
    const { rows } = await client.query<{ key: string; kind: 'invoice' | 'bill' }>('SELECT id AS key, kind FROM documents WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [tenant, missing]);
    for (const { key, kind } of rows) links.set(key, { to: kind, id: key });
  }
  for (const key of keysOf(causes, ['draft'])) links.set(key, { to: 'draft', id: key });
  return links;
}

const elsewhere: Partial<Record<Cause['what'], CompareLink>> = { uncoded: { to: 'lines' }, held: { to: 'held' } };

const line = ({ code, name, theirs, ours, explained, foreign, open }: Line): CompareLine => ({
  code,
  name,
  theirs: String(theirs),
  ours: String(ours),
  explained: String(explained),
  foreign,
  open,
});

export function comparisonAnswer({ date, currency, causes, differences, small, unmatched, monthColumn, waiting }: Compared, links: Map<string, CompareLink>): Comparison {
  return {
    date,
    currency,
    decimals: decimalsOf(currency)!,
    waiting,
    monthColumn,
    causes: causes.map(({ what, found, parts, likely, perhaps }) => ({
      what,
      ...(perhaps && { perhaps }),
      found: found.map(({ key, of }): CompareFound => ({ of: of ?? null, link: (key ? links.get(key) : elsewhere[what]) ?? null })),
      on: parts.map(({ line: code, amount, earlier }) => ({ code, amount: String(amount), ...(earlier && { earlier }) })),
      likely: likely ? { code: likely.line, amount: String(likely.amount) } : null,
    })),
    differences: differences.map(line),
    small: small.map(line),
    unmatched: unmatched.map(({ code, name, theirs }) => ({ code, name, theirs: String(theirs) })),
    pairs: otherWayRound(differences).map(([first, second]) => [first.code!, second.code!]),
  };
}

export function gstComparisonAnswer({ period, currency, differences, items, leftOut, unclaimed, unfiled, uncoded, waiting }: ComparedReturn): GstComparison {
  const large = differences.some((difference) => !smallDifference(difference));
  return {
    period,
    currency,
    decimals: decimalsOf(currency)!,
    differences: differences.map((difference) => ({
      box: difference.box,
      theirs: String(difference.theirs),
      ours: String(difference.ours),
      small: smallDifference(difference),
    })),
    items: large ? items.map(returnItem) : [],
    leftOut: leftOut.map(returnItem),
    unclaimed: unclaimed.map(returnItem),
    unfiled,
    uncoded,
    waiting,
  };
}
