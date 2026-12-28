import type { CompareEntries, CompareEntry, CompareEntryItem } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { addDays } from '../dates.ts';
import { readHistory } from '../history/read.ts';
import { decimalsOf } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';
import { readGeneralLedger } from '../reports/general-ledger.ts';
import { placedEverywhere } from '../reports/imported.ts';
import type { PlacedAccount } from '../reports/profit-and-loss.ts';
import { books, postedByEntry } from '../reports/reports.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { explainedBy, pairEntries, type Item, type Ours, type Theirs } from './entries.ts';
import type { CompareMapping } from './mapping.ts';
import { unknownCodes } from './trial-balance.ts';

const mostLines = 20_000;
const daysPast = 14;
const anyDay = { startsOn: '0001-01-01', endsOn: '9999-12-31' };

type Asked = { date: string; codes: string[]; mapping: CompareMapping; abandoned?: () => boolean };

export async function compareEntries(
  database: Database,
  ledger: Pick<Reads, 'listAccountLines'>,
  tenant: string,
  bytes: Uint8Array,
  { date, codes, mapping, abandoned }: Asked,
): Promise<CompareEntries | Refused> {
  if (!mapping.entries) return refused({ code: 'no_matching', message: 'name the columns of the file of entries first' });
  const found = await books<PlacedAccount>(database, tenant, date);
  if ('refused' in found) return found;
  const { ledgerId, currency, unsettled } = found;
  const unknown = unknownCodes(placedEverywhere(found.chart), mapping);
  if (unknown) return unknown;
  const members = codes.flatMap((line) => line.split(' + ').map((code) => [code, line] as const));
  const lineOf = new Map(members);
  const accounts = found.chart.filter(({ code }) => lineOf.has(code));
  if (!codes.length || accounts.length !== members.length) return refused({ code: 'unknown_code', message: 'codes names accounts of the chart, each once' });
  const file = readHistory(bytes, mapping.entries, { currency, ...anyDay });
  if ('refused' in file) return file;

  const from = `${date.slice(0, 7)}-01`;
  const known = new Set(found.chart.map(({ code }) => code));
  const unmatched = new Map<string, number>();
  const theirs: Theirs[] = [];
  let outside = 0;
  for (const { row, date: day, account, description, reference, debit, credit } of file.rows) {
    const code = mapping.file.accounts.get(account) ?? account;
    if (day! < from || day! > date) outside += 1;
    else if (!known.has(code)) unmatched.set(account, (unmatched.get(account) ?? 0) + 1);
    else if (lineOf.has(code)) theirs.push({ row, day: day!, code: lineOf.get(code)!, net: debit - credit, reference, description });
  }

  if (theirs.length > mostLines) return refused({ code: 'too_large', message: `over ${mostLines} rows of the file are on these accounts: ask fewer of them` });
  const booked = await readGeneralLedger(ledger, tenant, ledgerId, accounts, { from, to: addDays(date, daysPast), limit: mostLines, abandoned });
  if ('refused' in booked) return booked;
  const posted = await postedByEntry(database, tenant, booked.read.map(({ line }) => line));
  const foreign = new Set<string>();
  const ours = booked.read.flatMap(({ account, line }): Ours[] => {
    const code = lineOf.get(account.code)!;
    if (line.currency !== currency) {
      foreign.add(code);
      return [];
    }
    const entry = posted.get(line.entry_id);
    const documents = entry?.documents ?? [];
    const said = [entry?.description, entry?.contact, ...documents.map(({ party }) => party)];
    return [
      {
        entryId: line.entry_id,
        code,
        day: line.posting_date,
        net: line.side === 'SIDE_DEBIT' ? BigInt(line.amount) : -BigInt(line.amount),
        description: [...new Set(said.filter(Boolean))].join('; '),
        documents: documents.map(({ id, kind, number }) => ({ id, kind: kind as 'invoice' | 'bill', number })),
      },
    ];
  });

  const { items, daysSummed } = pairEntries(theirs, ours, date);
  return {
    from,
    to: date,
    currency,
    decimals: decimalsOf(currency)!,
    daysSummed,
    waiting: unsettled.count,
    outside,
    unmatched: [...unmatched].map(([code, rows]) => ({ code, rows })),
    foreign: [...foreign],
    accounts: listed(items, codes).map(([code, on]) => ({ code, explained: String(explainedBy(on, code, date)), items: on.map(answered) })),
  };
}

function listed(items: Item[], codes: string[]): [string, Item[]][] {
  const found = new Map(codes.map((code) => [code, [] as Item[]]));
  for (const item of items) {
    for (const code of new Set([item.theirs?.code, item.ours?.code])) if (code !== undefined) found.get(code)!.push(item);
  }
  return [...found];
}

const entry = ({ code, day, net, description }: Theirs | Ours): CompareEntry => ({ code, day, amount: String(net), description });

const answered = ({ kind, theirs, ours }: Item): CompareEntryItem => ({
  kind,
  ...(theirs && { theirs: { ...entry(theirs), row: theirs.row, reference: theirs.reference } }),
  ...(ours && { ours: { ...entry(ours), entryId: ours.entryId, documents: ours.documents } }),
});
