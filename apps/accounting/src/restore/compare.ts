import { splitCsv } from '../../../../libs/api/src/csv.ts';
import { part, partRows, type PlainPart } from '../../../../libs/database/src/export/plain.ts';
import { today } from '../dates.ts';
import { walkJournal, type JournalLine } from '../reports/journal-walk.ts';
import { trialBalanceFile, trialBalanceParts } from '../reports/plain.ts';
import type { Reads } from '../reports/trial-balance.ts';
import type { Archive } from './archive.ts';
import type { Booked, NewIds, ToBook } from './load.ts';

type Balances = Map<string, string>;

function balances(parts: Iterable<Buffer>): Balances {
  const found: Balances = new Map();
  for (const data of parts) {
    for (const { fields } of splitCsv(data.toString('utf8'), 0, partRows + 1).records.slice(1)) {
      const [date, code, , currency, debit, credit] = fields;
      found.set(`${date}, account ${code}, ${currency}`, debit ? `debit ${debit}` : `credit ${credit}`);
    }
  }
  return found;
}

async function exported(archive: Archive): Promise<Buffer[]> {
  const found: Buffer[] = [];
  for (let number = 1; ; number += 1) {
    const data = await archive.plain(part(trialBalanceFile, number, []).name);
    if (!data) return found;
    found.push(data);
  }
}

export function differing(before: Balances, now: Balances): string[] {
  return [...new Set([...before.keys(), ...now.keys()])]
    .filter((key) => before.get(key) !== now.get(key))
    .sort()
    .map((key) => `${key}: ${before.get(key) ?? 'nothing'} in the export, ${now.get(key) ?? 'nothing'} in the ledger now`);
}

const written = (date: string, lines: [string, string, string, string][]) =>
  lines.map((line) => [date, ...line].join(' ')).sort().join('\n');

export function withoutWaiting(lines: JournalLine[], waiting: Booked[], accounts: NewIds['accounts']) {
  const inLedger = Map.groupBy(lines, ({ entry_external_id }) => entry_external_id);
  const found = new Set<string>();
  for (const { key, date, lines: own } of waiting) {
    const there = inLedger.get(key);
    if (!there) continue;
    const asked = written(date, own.map(({ account, side, amount, currency }) => [accounts.get(account)!, `SIDE_${side.toUpperCase()}`, amount, currency]));
    const held = written(date, there.map(({ account_id, side, amount, currency }) => [account_id, side, amount, currency]));
    if (asked === held && there.every(({ posting_date }) => posting_date === date)) found.add(key);
  }
  return { lines: lines.filter(({ entry_external_id }) => !found.has(entry_external_id)), held: found.size };
}

export async function differences(
  archive: Archive,
  ledger: Reads,
  tenant: string,
  { books, chart, history, waiting }: ToBook,
  ids: NewIds,
): Promise<{ found: string[]; held: number }> {
  const opened = chart.map((account) => ({ ...account, type: '', ledgerAccount: ids.accounts.get(account.id) ?? null }));
  const journal = await walkJournal(ledger, tenant, ids.books, opened);
  const { lines, held } = withoutWaiting(journal.lines, waiting, ids.accounts);
  const named = opened.flatMap(({ ledgerAccount, code, name }) => (ledgerAccount ? [{ ledgerAccount, code, name }] : []));
  const now: PlainPart[] = [...trialBalanceParts(lines, named, today(books!.timeZone, archive.began), history)];
  return { found: differing(balances(await exported(archive)), balances(now.map(({ data }) => data))), held };
}
