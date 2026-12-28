import type { PoolClient } from 'pg';
import type { BalanceSheet, YearEndBox, YearEndLook } from '../../../../libs/api/src/routes.ts';
import type { ReportLine, ReportLines, YearEndForm } from '../countries/report.ts';
import { lineOf, type Placed } from './lines.ts';
import { unbookedStates } from './owed.ts';

export type Chart = (Placed & { id: string; code: string; name: string })[];

export type Movement = { posting: string; kind: string; account: string; currency: string; net: string; earlier: boolean; undone: string | null; writeDown: boolean; depreciates: boolean };

const movements = `SELECT p.id AS posting, p.kind, l.account_id AS account, l.currency,
    sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END)::text AS net,
    coalesce(bool_or(o.posting_date < $2), false) AS earlier, max(o.kind) AS undone,
    NOT EXISTS (SELECT 1 FROM posting_lines d
      WHERE d.tenant_id = $1 AND d.posting_id = p.id AND d.side = 'debit' AND NOT d.account_id = ANY($5)) AS "writeDown",
    EXISTS (SELECT 1 FROM posting_lines d
      WHERE d.tenant_id = $1 AND d.posting_id = p.id AND d.account_id = ANY($5)) AS depreciates
  FROM postings p
  JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
  LEFT JOIN postings o ON o.tenant_id = p.tenant_id AND o.id = p.reverses_posting_id
  WHERE p.tenant_id = $1 AND p.posting_date BETWEEN $2 AND $3 AND p.state NOT IN ${unbookedStates} AND p.kind <> 'opening'
    AND o.kind IS DISTINCT FROM 'opening' AND l.account_id = ANY($4)
  GROUP BY p.id, p.kind, l.account_id, l.currency, l.side`;

function accountsOf(chart: Chart, reportLines: ReportLines, wanted: (line: ReportLine) => boolean): Chart {
  const keys = new Set(reportLines.lines.filter(wanted).map(({ key }) => key));
  return chart.filter((account) => keys.has(lineOf(account, reportLines)));
}

function movedAccounts(form: YearEndForm, reportLines: ReportLines, chart: Chart) {
  return {
    additions: accountsOf(chart, reportLines, ({ box }) => form.additions.of.includes(box ?? '')),
    paid: form.paid.map((box) => ({ box, accounts: accountsOf(chart, reportLines, ({ movementBox }) => movementBox === box) })),
  };
}

export async function movementsOf(
  client: PoolClient,
  tenant: string,
  { from, to }: { from: string; to: string },
  form: YearEndForm,
  reportLines: ReportLines,
  chart: Chart,
): Promise<Movement[]> {
  const { additions, paid } = movedAccounts(form, reportLines, chart);
  const wanted = [...additions, ...paid.flatMap(({ accounts }) => accounts)].map(({ id }) => id);
  if (!wanted.length) return [];
  const depreciation = accountsOf(chart, reportLines, ({ box }) => box === form.depreciation).map(({ id }) => id);
  return (await client.query<Movement>(movements, [tenant, from, to, wanted, depreciation])).rows;
}

function bothWays(rows: Movement[], accounts: Chart): Set<string> {
  const ids = new Set(accounts.map(({ id }) => id));
  const own = rows.filter(({ account, kind }) => kind !== 'reversal' && ids.has(account));
  const raised = new Set(own.filter(({ net }) => BigInt(net) > 0n).map(({ posting }) => posting));
  return new Set(own.filter(({ posting, net }) => BigInt(net) < 0n && raised.has(posting)).map(({ account }) => account));
}

function added(rows: Movement[], accounts: Chart): Movement[] {
  const ids = new Set(accounts.map(({ id }) => id));
  const own = rows.filter(({ account }) => ids.has(account));
  const posted = new Map<string, bigint>();
  for (const { posting, net } of own) posted.set(posting, (posted.get(posting) ?? 0n) + BigInt(net));
  return own.filter(({ posting, kind, undone }) => {
    const net = posted.get(posting)!;
    const takesBack = kind === 'credit' || (kind === 'reversal' && undone !== 'credit');
    return takesBack ? net < 0n : net > 0n;
  });
}

export function undepreciated(form: YearEndForm, reportLines: ReportLines, chart: Chart, rows: Movement[], sheet: BalanceSheet): YearEndLook[] {
  const keys = reportLines.lines.filter(({ box }) => form.wearing.includes(box ?? '')).map(({ key }) => key);
  const lines = sheet.sections.filter(({ key }) => key === 'assets').flatMap((section) => section.lines);
  return keys.flatMap((key) => {
    const ids = new Set(accountsOf(chart, reportLines, (line) => line.key === key).map(({ id }) => id));
    const writtenOff = new Map<string, bigint>();
    for (const { depreciates, account, currency, net } of rows) {
      const own = `${account} ${currency}`;
      if (depreciates && ids.has(account)) writtenOff.set(own, (writtenOff.get(own) ?? 0n) + BigInt(net));
    }
    if ([...writtenOff.values()].some((net) => net < 0n)) return [];
    return lines
      .filter((line) => line.key === key)
      .flatMap((line) => line.accounts)
      .filter(({ amount }) => BigInt(amount.amount) > 0n)
      .map(({ code, name }): YearEndLook => ({ key: 'not_depreciated', account: { code, name } }));
  });
}

export function buildMoved(
  form: YearEndForm,
  reportLines: ReportLines,
  currency: string,
  chart: Chart,
  rows: Movement[] | null,
  sheet: BalanceSheet,
): { boxes: Map<string, Pick<YearEndBox, 'amount' | 'accounts'>>; look: YearEndLook[] } {
  const money = (amount: bigint) => ({ amount: String(amount), currency });
  const boxes = new Map<string, Pick<YearEndBox, 'amount' | 'accounts'>>();
  const look: YearEndLook[] = [];
  const fill = (box: string, accounts: { code: string; name: string; amount: bigint }[]) =>
    boxes.set(box, {
      amount: money(accounts.reduce((all, { amount }) => all + amount, 0n)),
      accounts: accounts.map(({ code, name, amount }) => ({ code, name, amount: money(amount) })),
    });
  const summed = (moved: Movement[], accounts: Chart) =>
    accounts.flatMap(({ id, code, name }) => {
      const own = moved.filter(({ account }) => account === id);
      return own.length ? [{ code, name, amount: own.reduce((all, { net }) => all + BigInt(net), 0n) }] : [];
    });
  const listed = (key: YearEndLook['key'], accounts: Chart, ids: Set<string>) =>
    look.push(...accounts.filter(({ id }) => ids.has(id)).map(({ code, name }) => ({ key, account: { code, name } })));
  if (rows) {
    const { additions, paid } = movedAccounts(form, reportLines, chart);
    const home = rows.filter((row) => row.currency === currency);
    fill(form.additions.box, summed(added(home, additions), additions));
    listed('netted', additions, bothWays(home, additions));
    for (const { box, accounts } of paid) fill(box, summed(home, accounts));
    const wanted = [...additions, ...paid.flatMap(({ accounts }) => accounts)];
    const assets = new Set(additions.map(({ id }) => id));
    const takenBack = home.filter(
      ({ account, kind, net, writeDown }) => kind !== 'reversal' && BigInt(net) < 0n && !(writeDown && assets.has(account)),
    );
    listed('credited', wanted, new Set(takenBack.map(({ account }) => account)));
    listed('earlier_reversed', wanted, new Set(home.filter(({ earlier }) => earlier).map(({ account }) => account)));
    const foreign = new Set(rows.filter((row) => row.currency !== currency).map(({ account }) => account));
    listed('other_currency', chart, foreign);
  }
  const owners = reportLines.lines.filter(({ movementBox }) => movementBox === form.owners);
  const balances = sheet.sections.flatMap((section) =>
    section.lines
      .filter((line) => owners.some(({ key }) => key === line.key))
      .flatMap((line) =>
        line.accounts.map(({ code, name, amount }) => ({
          code,
          name,
          amount: section.key === 'assets' ? -BigInt(amount.amount) : BigInt(amount.amount),
        })),
      ),
  );
  fill(form.owners, balances);
  return { boxes, look };
}
