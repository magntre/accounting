import { splitCsv } from '../../../../libs/api/src/csv.ts';
import { part, partRows, type PlainPart } from '../../../../libs/database/src/export/plain.ts';
import { today } from '../dates.ts';
import { walkJournal } from '../reports/journal-walk.ts';
import { trialBalanceFile, trialBalanceParts } from '../reports/plain.ts';
import type { Reads } from '../reports/trial-balance.ts';
import type { Archive } from './archive.ts';
import type { NewIds, ToBook } from './load.ts';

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

export async function differences(
  archive: Archive,
  ledger: Reads,
  tenant: string,
  { books, chart, history }: ToBook,
  ids: NewIds,
): Promise<string[]> {
  const opened = chart.map((account) => ({ ...account, type: '', ledgerAccount: ids.accounts.get(account.id) ?? null }));
  const { lines } = await walkJournal(ledger, tenant, ids.books, opened);
  const named = opened.flatMap(({ ledgerAccount, code, name }) => (ledgerAccount ? [{ ledgerAccount, code, name }] : []));
  const now: PlainPart[] = [...trialBalanceParts(lines, named, today(books!.timeZone, archive.began), history)];
  return differing(balances(await exported(archive)), balances(now.map(({ data }) => data)));
}
