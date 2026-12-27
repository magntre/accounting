import { status } from '@grpc/grpc-js';
import type { AccountLine as LedgerLine } from '../../../../libs/ledger/src/ledger.ts';
import type { Unsettled } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { books, postedByEntry } from './reports.ts';
import type { ChartAccount, Reads } from './trial-balance.ts';

const pageSize = 1_000;
const atOnce = 8;

type LineReads = Pick<Reads, 'listAccountLines'>;

export type GeneralLedgerLine = {
  date: string;
  code: string;
  name: string;
  entryId: string;
  description: string;
  contacts: string;
  documents: string;
  note: string;
  side: LedgerLine['side'];
  amount: string;
  currency: string;
};

export type GeneralLedger = {
  to: string;
  lines: GeneralLedgerLine[];
  homeCurrency: string;
  unsettled: Unsettled;
  final: boolean;
  closedThrough: string | null;
};

type Read = { account: ChartAccount; line: LedgerLine };
type Asked = { from: string; to: string; limit: number };

const listed = (values: string[]) => [...new Set(values)].join('; ');
const order = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export async function readGeneralLedger(
  ledger: LineReads,
  tenant: string,
  ledgerId: string,
  accounts: ChartAccount[],
  { from, to, limit }: Asked,
): Promise<{ read: Read[]; final: boolean } | Refused> {
  const opened = accounts.filter((account): account is ChartAccount & { ledgerAccount: string } => Boolean(account.ledgerAccount));
  const read: Read[] = [];
  let final = true;
  const readAll = async (account: (typeof opened)[number]) => {
    let page = '';
    do {
      const wanted = { from_date: from, to_date: to, page_size: pageSize, page_token: page };
      const found = await ledger.listAccountLines(tenant, ledgerId, account.ledgerAccount, wanted);
      final &&= found.final;
      for (const line of found.lines) read.push({ account, line });
      page = found.next_page_token;
      if (page && !found.lines.length) throw Object.assign(new Error('an empty page with more to come'), { code: status.UNAVAILABLE });
    } while (page && read.length <= limit);
  };
  for (let at = 0; at < opened.length; at += atOnce) {
    await Promise.all(opened.slice(at, at + atOnce).map(readAll));
    if (read.length > limit) return refused({ code: 'too_large', message: `the range has over ${limit} lines` });
  }
  return { read, final };
}

export async function generalLedger(
  database: Database,
  ledger: LineReads,
  tenant: string,
  asked: Asked,
): Promise<GeneralLedger | Refused> {
  const held = await books(database, tenant, asked.to);
  if ('refused' in held) return held;
  const found = await readGeneralLedger(ledger, tenant, held.ledgerId, held.chart, asked);
  if ('refused' in found) return found;
  const ours = await postedByEntry(database, tenant, found.read.map(({ line }) => line));
  const lines = found.read.map(({ account: { code, name }, line }) => {
    const posted = ours.get(line.entry_id);
    const documents = posted?.documents ?? [];
    return {
      date: line.posting_date,
      code,
      name,
      entryId: line.entry_id,
      description: posted?.description ?? '',
      contacts: listed([posted?.contact, ...documents.map(({ party }) => party)].filter((name) => typeof name === 'string')),
      documents: listed(documents.map(({ kind, number }) => `${kind} ${number}`)),
      note: posted?.note ?? '',
      side: line.side,
      amount: line.amount,
      currency: line.currency,
    };
  });
  lines.sort((a, b) => order(a.date, b.date) || order(a.entryId, b.entryId) || order(a.code, b.code));
  return { to: asked.to, lines, homeCurrency: held.currency, unsettled: held.unsettled, final: found.final, closedThrough: held.closedThrough };
}
