import { status } from '@grpc/grpc-js';
import type { AccountLine as LedgerLine } from '../../../../libs/ledger/src/ledger.ts';
import type { Unsettled } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { keeper } from './journal-walk.ts';
import { books, postedByEntry } from './reports.ts';
import type { ChartAccount, Reads } from './trial-balance.ts';

export const mostExportLines = 250_000;
const pageSize = 1_000;
const atOnce = 8;
const chunkLines = 1_000;

type LineReads = Pick<Reads, 'listAccountLines'>;

export type GeneralLedgerLine = {
  date: string;
  code: string;
  name: string;
  entryId: string;
  key: string;
  description: string;
  contact: string;
  documents: { id: string; kind: string; number: string; party: string }[];
  note: string;
  side: LedgerLine['side'];
  amount: string;
  currency: string;
};

export type LedgerHead = {
  to: string;
  homeCurrency: string;
  unsettled: Unsettled;
  final: boolean;
  closedThrough: string | null;
};

export type GeneralLedger = LedgerHead & { balanced: boolean; chunks: () => AsyncGenerator<GeneralLedgerLine[]> };

type Kept = Pick<LedgerLine, 'entry_id' | 'posting_date' | 'side' | 'amount' | 'currency' | 'entry_external_id'>;
type Read = { account: ChartAccount; line: Kept };
type Asked = { from: string; to: string; code?: string; limit?: number; abandoned?: () => boolean };

const order = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export async function readGeneralLedger(
  ledger: LineReads,
  tenant: string,
  ledgerId: string,
  accounts: ChartAccount[],
  { from, to, limit = mostExportLines, abandoned = () => false }: Asked,
): Promise<{ read: Read[]; final: boolean } | Refused> {
  const opened = accounts.filter((account): account is ChartAccount & { ledgerAccount: string } => Boolean(account.ledgerAccount));
  const read: Read[] = [];
  const kept = keeper();
  let final = true;
  const readAll = async (account: (typeof opened)[number]) => {
    let page = '';
    do {
      if (abandoned()) throw new Error('nobody is waiting for this file any more');
      const wanted = { from_date: from, to_date: to, page_size: pageSize, page_token: page };
      const found = await ledger.listAccountLines(tenant, ledgerId, account.ledgerAccount, wanted);
      final &&= found.final;
      for (const { entry_id, entry_external_id, posting_date, side, amount, currency } of found.lines) {
        const line = {
          entry_id: kept(entry_id),
          entry_external_id: kept(entry_external_id),
          posting_date: kept(posting_date),
          side: kept(side),
          amount: kept(amount),
          currency: kept(currency),
        };
        read.push({ account, line });
      }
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

function balanced(read: Read[]): boolean {
  const net = new Map<string, bigint>();
  for (const { line: { side, amount, currency } } of read) {
    net.set(currency, (net.get(currency) ?? 0n) + (side === 'SIDE_DEBIT' ? BigInt(amount) : -BigInt(amount)));
  }
  return [...net.values()].every((left) => !left);
}

async function* described(database: Database, tenant: string, read: Read[]): AsyncGenerator<GeneralLedgerLine[]> {
  for (let at = 0; at < read.length; at += chunkLines) {
    const chunk = read.slice(at, at + chunkLines);
    const ours = await postedByEntry(database, tenant, chunk.map(({ line }) => line));
    yield chunk.map(({ account: { code, name }, line }) => {
      const posted = ours.get(line.entry_id);
      const documents = posted?.documents ?? [];
      return {
        date: line.posting_date,
        code,
        name,
        entryId: line.entry_id,
        key: line.entry_external_id,
        description: posted?.description ?? '',
        contact: posted?.contact ?? '',
        documents,
        note: posted?.note ?? '',
        side: line.side,
        amount: line.amount,
        currency: line.currency,
      };
    });
  }
}

export async function generalLedger(
  database: Database,
  ledger: LineReads,
  tenant: string,
  asked: Asked,
): Promise<GeneralLedger | Refused> {
  const held = await books(database, tenant, asked.to);
  if ('refused' in held) return held;
  const accounts = asked.code === undefined ? held.chart : held.chart.filter(({ code }) => code === asked.code);
  if (asked.code !== undefined && !accounts.length) return refused({ code: 'no_account', message: 'there is no account with this code' });
  const found = await readGeneralLedger(ledger, tenant, held.ledgerId, accounts, asked);
  if ('refused' in found) return found;
  if (asked.code === undefined) {
    found.read.sort((a, b) => order(a.line.posting_date, b.line.posting_date) || order(a.line.entry_id, b.line.entry_id) || order(a.account.code, b.account.code));
  }
  const unopened = asked.code !== undefined && !accounts[0].ledgerAccount;
  return {
    to: asked.to,
    homeCurrency: held.currency,
    unsettled: held.unsettled,
    final: found.final && !unopened,
    closedThrough: held.closedThrough,
    balanced: balanced(found.read),
    chunks: () => described(database, tenant, found.read),
  };
}
