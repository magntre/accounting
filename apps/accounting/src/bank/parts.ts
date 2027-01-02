import type { Dated } from '../tax/settings.ts';
import type { Country } from '../countries/country.ts';
import type { Day, TaxCode } from '../countries/tax.ts';
import type { AccountRole } from '../../../../libs/api/src/account-roles.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { judgeAllocation, type Allocation, type OpenDocument } from './allocation.ts';
import { atMost, foreignCurrencies, largest, type Money } from '../money.ts';
import { signedAmount } from './statement.ts';
import { drawnFrom, type Covered } from '../fx/carried.ts';
import { halfDown } from '../fx/rate.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import { accountCode, notInUse } from '../books/not-in-use.ts';
import { heldRole, judgeHeld, type Held } from './money-held.ts';
import { namesHeld, type Refund } from './money-refund.ts';

export const mostParts = 50;
export const partsBytes = 32 * 1024;

export type CodedPart = {
  account: string;
  amount: string;
  tax?: string;
  reason?: string;
  supplyInfo?: string;
  currency?: string;
  taken?: string;
  fee?: string;
  feeAccount?: string;
  other?: string;
  held?: string;
  from?: string;
  fromPart?: string;
  document?: undefined;
};
export type DocumentPart = { document: string; amount: string; settles?: string; account?: undefined; tax?: undefined };
export type Part = CodedPart | DocumentPart;
export type Account = { id: string; code: string; role: string | null; bank: boolean; canOwe?: boolean; stopped?: boolean; type?: string };
export type Side = 'debit' | 'credit';
export type EntryPart = { account: string; side: Side; amount: bigint; currency?: string };
export type SupplyInfo = 'held' | 'not_held';

export type TaxRow = {
  position: number;
  direction: TaxCode['direction'];
  code: string;
  reason: string | null;
  net: bigint;
  tax: bigint;
  gross: bigint;
  supplyInfo: SupplyInfo | null;
  home?: Amounts;
  rate?: (string | null)[];
};
export type Amounts = { net: bigint; tax: bigint; gross: bigint };
export type Foreign = {
  currency: string;
  toHome: (amount: bigint) => bigint | undefined;
  carried?: bigint;
  clearing: string;
  result?: string;
  drawn?: Drawn;
  settle?: (value: bigint) => bigint;
};
export type Drawn = { account: string; currency: string; amount: bigint; value: bigint; below?: boolean };
export type Payouts = { clearing: string; result?: string; released: Map<number, Covered> };

export type Paid = Allocation & { position: number; taxCurrency: string };
export type Exchange = { currency: string; rows: Map<number, bigint>; line?: bigint };
export type Coding = {
  lines: EntryPart[];
  rows: TaxRow[];
  paid: Paid[];
  exchange: Exchange;
  warnings: string[];
  hints: string[];
  carried?: bigint;
  drawn?: Drawn[];
  held?: Held[];
  refunds?: Refunded[];
};
export type Refunded = { position: number; from: string; part: number; amount: bigint; home: bigint };

export type Given = {
  line: { date: Day; amount: bigint; currency: string; bank: string };
  accounts: Account[];
  documents?: OpenDocument[];
  country: Country;
  settings?: Dated;
  foreign?: Foreign;
  payouts?: Payouts;
  refunds?: Map<number, Refund>;
  invoicesOpen: boolean;
  transfer?: { named: string; to: Account };
};

const payoutFields = ['currency', 'taken', 'fee', 'feeAccount'];
const fields = ['account', 'amount', 'tax', 'reason', 'supplyInfo', 'other', 'held', 'from', 'fromPart', ...payoutFields];
const documentFields = ['document', 'amount', 'settles'];

const badParts = () =>
  refused({
    code: 'bad_parts',
    message:
      `the parts are a JSON array of 1 to ${mostParts} objects of texts: account and amount, ` +
      'and tax, reason and supplyInfo, and other when the account is another bank account, ' +
      'and held when it is the account for money held for customers, ' +
      'or from and fromPart when money held is given back, ' +
      'or document and amount, and settles when the document is in another ' +
      'currency; a payout from a gateway account in another currency also has currency and taken, and, ' +
      'when the gateway kept a fee, fee and feeAccount',
  });

export function readParts(bytes: Uint8Array): Part[] | Refused {
  if (bytes.length > partsBytes) return badParts();
  let given: unknown;
  try {
    given = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return badParts();
  }
  return partsFrom(given);
}

export function partsFrom(given: unknown): Part[] | Refused {
  if (!Array.isArray(given) || !given.length || given.length > mostParts) return badParts();
  const fit = given.every((part) => {
    if (typeof part !== 'object' || part === null || typeof part.amount !== 'string') return false;
    const [named, allowed] = 'document' in part ? [part.document, documentFields] : [part.account, fields];
    return (
      typeof named === 'string' &&
      Object.entries(part).every(([key, value]) => allowed.includes(key) && typeof value === 'string')
    );
  });
  return fit ? (given as Part[]) : badParts();
}

const sideOf = (value: bigint, moneyIn: Side): Side => (value > 0n ? moneyIn : moneyIn === 'debit' ? 'credit' : 'debit');
const size = (value: bigint) => (value < 0n ? -value : value);

export function entryPart(account: string, value: bigint, moneyIn: Side): EntryPart[] {
  return value ? [{ account, side: sideOf(value, moneyIn), amount: size(value) }] : [];
}

const coded = new Set(['tax', 'gateway_clearing']);

export const nameable = (account: Account) => !accountProblem(account, 'outside', true);

export function accountProblem(account: Account, tax: string | undefined, registered: boolean): string | undefined {
  if (account.stopped) return notInUse;
  if (account.bank) return 'a part does not name a bank account';
  if (account.role === 'opening_balances') return 'the opening balances account takes no coding';
  const { role } = account;
  if (!role || role === 'sales') return;
  if (role === 'transfers') return 'name your other bank account instead of the transfers account';
  if (!coded.has(role)) return `the ${role} account moves only with documents`;
  if (registered && tax !== 'outside') return `the ${role} account is coded with the code outside`;
}

type Roles = { tax?: Account; taxPending?: Account; receivable?: Account; payable?: Account };
type Moved = { settled: EntryPart[]; due: EntryPart[] };

export function allocate(
  { kind, tax }: Allocation,
  value: bigint,
  { receivable, payable, ...roles }: Roles,
): Moved | Refusal {
  const settled = kind === 'invoice' ? receivable : payable;
  const needed = kind === 'invoice' ? 'receivable' : 'payable';
  const held: Partial<Record<AccountRole, Account>> = { [needed]: settled, tax: roles.tax, tax_pending: roles.taxPending };
  const missing = missingRoles((role) => held[role], needed, ...(tax ? (['tax', 'tax_pending'] as const) : []));
  if (missing.length) return noRole(...missing);
  const due = kind === 'invoice' ? tax : -tax;
  const moved = due ? [...entryPart(roles.taxPending!.id, -due, 'credit'), ...entryPart(roles.tax!.id, due, 'credit')] : [];
  return { settled: entryPart(settled!.id, value, 'credit'), due: moved };
}

type Settling = { home: string; line: Given['line']; paid: bigint };
type Settled = { amount: bigint; currency: string; paid: bigint };

function settledBy(part: DocumentPart, { currency, kind, supplied }: OpenDocument, { home, line, paid }: Settling): Settled | Refusal & { column: string } {
  const problem = (column: string, code: string, message: string) => ({ column, code, message });
  const abroad = currency !== line.currency;
  if (kind === 'invoice' && currency !== home && line.date < supplied) {
    const again = `void the invoice if nothing else is on it, or credit it in full, and enter it again with ${line.date} as the day money was first received`;
    return problem('document', 'not-built', `this money came before the invoice in another currency: ${again}`);
  }
  if (abroad && line.currency !== home) return problem('document', 'not-built', `the ${kind} is in another currency than the line`);
  if (!abroad) {
    const unused = problem('settles', 'bad_parts', 'settles goes with a document in another currency than the line');
    return part.settles === undefined ? { amount: paid, currency, paid } : unused;
  }
  const amount = signedAmount(part.settles ?? '', currency);
  if (amount && amount > 0n === paid > 0n) return { amount, currency, paid };
  return problem('settles', 'bad_amount', `say in settles what it settles in ${currency}, with the sign of the amount`);
}

export const asksSupplyInfo = (direction: TaxCode['direction'], taxed: boolean) => direction === 'purchase' && taxed;

function supplyInfo(part: { supplyInfo?: string }, { direction, taxed }: TaxCode, tax: bigint): SupplyInfo | null | undefined {
  const said = part.supplyInfo === 'held' || part.supplyInfo === 'not_held' ? part.supplyInfo : undefined;
  if (asksSupplyInfo(direction, tax !== 0n)) return said;
  if (part.supplyInfo === undefined) return null;
  return said && asksSupplyInfo(direction, taxed) ? null : undefined;
}

type Taxing = { gross: Money; documentGross: Money; date: Day; country: Country; settings: Dated };
type Taxed = { tax: bigint; row: Omit<TaxRow, 'position'> };

export function judgeTax(
  part: { tax?: string; reason?: string; supplyInfo?: string },
  { gross, documentGross, date, country, settings }: Taxing,
): Taxed | { refused: (Refusal & { column: string })[] } {
  const { tax: chosen = '', reason } = part;
  const split = country.tax.split({ code: chosen, reason, gross, documentGross, date }, settings);
  if ('refused' in split) return { refused: split.refused.map((problem) => ({ ...problem, column: 'tax' })) };
  const code = country.tax.codes(settings).find(({ code }) => code === chosen)!;
  const held = supplyInfo(part, code, split.tax);
  if (held === undefined) {
    const message = 'say held or not_held for a purchase with tax, and nothing otherwise';
    return { refused: [{ column: 'supplyInfo', code: 'supply_info', message }] };
  }
  const { direction } = code;
  const booked = direction === 'purchase' ? -1n : 1n;
  const amounts = { net: booked * split.net, tax: booked * split.tax, gross: booked * split.gross };
  return { tax: split.tax, row: { direction, code: chosen, reason: reason ?? null, ...amounts, supplyInfo: held } };
}

const belowZero =
  'more is taken out of the gateway account than it holds: it goes below zero until the payments into it are booked. A refund already recorded on its invoice is not entered here again';

function inForeign({ net, tax, gross }: Amounts, foreignGross: bigint): Amounts & { home: Amounts } {
  const share = gross ? halfDown(size(foreignGross) * size(tax), size(gross)) : 0n;
  const signed = tax < 0n ? -share : share;
  return { net: foreignGross - signed, tax: signed, gross: foreignGross, home: { net, tax, gross } };
}

const payoutOf = (part: Part): CodedPart | undefined =>
  part.document === undefined && payoutFields.some((field) => field in part) ? part : undefined;

function payoutTerms(part: CodedPart) {
  const { currency = '' } = part;
  const known = foreignCurrencies.includes(currency);
  const taken = known && part.taken !== undefined ? signedAmount(part.taken, currency) : undefined;
  const fee = !known ? undefined : part.fee === undefined ? 0n : signedAmount(part.fee, currency);
  return { currency, known, taken, fee };
}

export function payoutsIn(parts: Part[]) {
  const found = new Map<string, { index: number; code: string; currency: string; taken: bigint }>();
  for (const [index, part] of parts.entries()) {
    const payout = payoutOf(part);
    if (!payout) continue;
    const { currency, taken } = payoutTerms(payout);
    const key = `${payout.account} ${currency}`;
    if (taken && taken > 0n && !found.has(key)) found.set(key, { index, code: payout.account, currency, taken });
  }
  return [...found.values()];
}

export function judgeCoding(parts: Part[], given: Given): Coding | Refused {
  const { line, accounts, documents = [], country, settings, foreign, payouts, invoicesOpen, transfer } = given;
  const toHome: Foreign['toHome'] = foreign?.toHome ?? ((amount) => amount);
  const homeCurrency = foreign?.currency ?? line.currency;
  const problems: Refusal[] = [];
  const rows: TaxRow[] = [];
  const lines: EntryPart[] = foreign ? [] : entryPart(line.bank, line.amount, 'debit');
  const warnings: string[] = [];
  const warn = (position: number, words: string) =>
    warnings.push(parts.length > 1 ? `part ${position}: ${words}.` : `${words[0]!.toUpperCase()}${words.slice(1)}.`);
  const known = new Map(accounts.map((account) => [account.code, account]));
  const holding = (role: string) => accounts.find((account) => account.role === role);
  const taxAccount = holding('tax');
  const roles = {
    tax: taxAccount,
    taxPending: holding('tax_pending'),
    receivable: holding('receivable'),
    payable: holding('payable'),
  };
  const open = new Map(documents.map((document) => [document.id, document]));
  const paid: Paid[] = [];
  const exchange: Exchange = { currency: homeCurrency, rows: new Map() };
  const saleCodes = new Set(
    settings && country.tax.codes(settings).filter(({ direction }) => direction === 'sale').map(({ code }) => code),
  );
  const sold = parts.reduce(
    (sum, part) => (saleCodes.has(part.tax ?? '') ? sum + size(signedAmount(part.amount, line.currency) ?? 0n) : sum),
    0n,
  );
  if (!line.amount) return refused({ code: 'no_amount', message: 'a line of zero moved no money, so it takes no coding' });
  let total = 0n;
  let converted = 0n;
  let valued = 0n;
  let drawn: Drawn | undefined;
  let settledAbroad = 0n;
  let revalued: bigint | undefined;
  const settling: EntryPart[] = [];
  const taken: Drawn[] = [];
  const held: Held[] = [];
  const refunds: Refunded[] = [];
  const badAt = (row: number) => (column: string, code: string, message: string) => problems.push({ code, row, column, message });
  function judged(part: CodedPart, value: bigint, sold: bigint, position: number, foreignAmount?: bigint) {
    const bad = badAt(position);
    let tax = 0n;
    if (settings) {
      if (part.tax === undefined) return void bad('tax', 'tax_code', 'a tax code is always chosen');
      const money = { minor: value, currency: homeCurrency };
      const documentGross = { ...money, minor: sold };
      const taxed = judgeTax(part, { gross: money, documentGross, date: line.date, country, settings });
      if ('refused' in taxed) return void taxed.refused.forEach(({ column, code, message }) => bad(column, code, message));
      if (taxed.row.supplyInfo === 'not_held') {
        warn(position, value > 0n ? 'this GST was not claimed, so it goes in no box of a GST return' : 'the GST is not claimed until you have the tax invoice');
      }
      tax = taxed.tax;
      const booked =
        foreign && foreignAmount !== undefined
          ? inForeign(taxed.row, taxed.row.direction === 'purchase' ? -foreignAmount : foreignAmount)
          : {};
      rows.push({ position, ...taxed.row, ...booked });
    } else if (part.tax !== undefined || part.reason !== undefined || part.supplyInfo !== undefined) {
      bad('tax', 'not-registered', 'not registered for tax on this date, so no tax code applies');
    }
    if (tax && !taxAccount) problems.push({ ...noRole('tax'), code: 'no_tax_account', row: position, column: 'tax' });
    return tax;
  }
  for (const [index, part] of parts.entries()) {
    const position = index + 1;
    const bad = badAt(position);
    const payout = payoutOf(part);
    if (payout) {
      if (foreign) {
        bad('currency', 'not-built', 'a payout into another currency than the home currency is not built yet');
        continue;
      }
      if (payout.held !== undefined) bad('held', 'bad_parts', 'held goes with the account for money held for customers');
      const value = signedAmount(payout.amount, line.currency);
      const { currency, known: supported, taken: amount, fee } = payoutTerms(payout);
      const gateway = known.get(payout.account);
      if (!value || value < 0n) bad('amount', 'bad_amount', 'what arrived from a payout is more than zero');
      else total += value;
      if (gateway?.role !== 'gateway_clearing') bad('account', 'account', 'a payout comes from a gateway clearing account');
      if (!supported) bad('currency', 'bad_currency', `currency is ${foreignCurrencies.join(' or ')}`);
      else if (!amount || amount < 0n) bad('taken', 'bad_amount', `what was taken is more than zero, ${atMost(currency)}`);
      else if (fee === undefined || fee < 0n || fee >= amount) bad('fee', 'bad_amount', 'the fee is zero or more and less than what was taken');
      if (!value || value < 0n || !amount || amount < 0n || fee === undefined || fee < 0n || fee >= amount) continue;
      const held = payouts?.released.get(index);
      if (held === undefined || !payouts) {
        bad('account', 'twice', 'one part takes each currency out of a gateway account');
        continue;
      }
      const feeHome = halfDown(fee * value, amount - fee);
      if (feeHome > largest) {
        bad('fee', 'bad_amount', `the fee comes to too much, ${atMost(line.currency)}`);
        continue;
      }
      const { value: released, below } = drawnFrom(held, amount, halfDown((value + feeHome) * held.short, amount));
      if (below) warn(position, belowZero);
      const difference = released - value - feeHome;
      if (difference && !payouts.result) {
        const { code, message, value: roles } = noRole('fx_result');
        problems.push({ code, message, value: roles, row: position, column: 'account' });
      }
      const own = [
        ...entryPart(gateway?.id ?? '', amount, 'credit'),
        ...entryPart(payouts.clearing, amount, 'debit'),
      ].map((each) => ({ ...each, currency }));
      lines.push(...own, ...entryPart(payouts.clearing, released, 'credit'));
      lines.push(...entryPart(payouts.result ?? '', difference, 'debit'));
      taken.push({ account: gateway?.id ?? '', currency, amount, value: released });
      if (!fee) {
        const stray = (['feeAccount', 'tax', 'reason', 'supplyInfo'] as const).find((field) => payout[field] !== undefined);
        if (stray) bad(stray, 'bad_parts', 'feeAccount, tax, reason and supplyInfo go with a fee');
        continue;
      }
      const account = payout.feeAccount === undefined ? undefined : known.get(payout.feeAccount);
      if (!account) {
        const missing = payout.feeAccount === undefined ? 'a fee needs feeAccount, the account it goes to' : 'no account has this code';
        bad('feeAccount', 'unknown_account', missing);
        continue;
      }
      const unfit = account.role ? 'a fee goes to an account without a role' : accountProblem(account, payout.tax, false);
      if (unfit) bad('feeAccount', accountCode(unfit), unfit);
      if (!feeHome) continue;
      const tax = judged(payout, -feeHome, feeHome, position);
      if (tax === undefined) continue;
      if (rows.some((row) => row.position === position && row.direction === 'sale')) bad('tax', 'tax_code', 'a fee takes a purchase tax code');
      lines.push(...entryPart(account.id, -feeHome - tax, 'credit'));
      if (taxAccount) lines.push(...entryPart(taxAccount.id, tax, 'credit'));
      continue;
    }
    if (part.document !== undefined) {
      const value = signedAmount(part.amount, line.currency);
      const document = open.get(part.document.toLowerCase());
      if (!value) bad('amount', 'bad_amount', 'an amount is not zero: a sign if any, then digits with the decimals of the currency');
      else total += value;
      if (!document) bad('document', 'unknown_document', 'there is no open item with this id');
      if (!value || !document) continue;
      const settles = settledBy(part, document, { home: homeCurrency, line, paid: value });
      if ('column' in settles) {
        bad(settles.column, settles.code, settles.message);
        continue;
      }
      if (paid.some((earlier) => earlier.document === document.id)) {
        bad('document', 'twice', 'one part pays a document: add its amounts up');
        continue;
      }
      const abroad = document.currency !== homeCurrency;
      const inHome = abroad ? document : { ...document, lines: document.lines.map((each) => ({ ...each, home: undefined })) };
      const allocation = judgeAllocation(settles.amount, inHome, {
        currency: settles.currency,
        country,
        registered: settings !== undefined,
      });
      if ('refused' in allocation) {
        for (const { code, message } of allocation.refused) bad('document', code, message);
        continue;
      }
      const moved = allocate(allocation, settles.amount, roles);
      if ('code' in moved) {
        problems.push({ ...moved, row: position, column: 'document' });
        continue;
      }
      allocation.warnings.forEach((warning) => warn(position, warning));
      paid.push({ ...allocation, position, taxCurrency: homeCurrency });
      if (settles.currency === homeCurrency) {
        lines.push(...moved.settled, ...moved.due);
        continue;
      }
      lines.push(...moved.due);
      const clearing = holding('fx_clearing');
      const { released } = allocation;
      if (!clearing) {
        problems.push({ ...noRole(...missingRoles(holding, 'fx_clearing', 'fx_result')), row: position, column: 'document' });
        continue;
      }
      if (released === undefined) {
        bad('document', 'not-built', 'this document carries no home value to release');
        continue;
      }
      const inDocument = (each: EntryPart) => ({ ...each, currency: settles.currency });
      const homeValue = allocation.kind === 'invoice' ? released : -released;
      settling.push(...moved.settled.map(inDocument));
      lines.push(...entryPart(clearing.id, homeValue, 'credit'));
      if (foreign) {
        const before = toHome(converted);
        converted += settles.amount;
        const after = toHome(converted);
        if (before === undefined || after === undefined) {
          bad('amount', 'too_large', 'the home value of the amount is too large');
          continue;
        }
        exchange.rows.set(position, after - before - homeValue);
        revalued = (revalued ?? 0n) + after - before - homeValue;
        valued += homeValue;
        settledAbroad += settles.amount;
        continue;
      }
      const difference = homeValue - settles.paid;
      const result = holding('fx_result');
      if (difference && !result) {
        problems.push({ ...noRole('fx_result'), row: position, column: 'document' });
        continue;
      }
      settling.push(...entryPart(clearing.id, settles.amount, 'debit').map(inDocument));
      lines.push(...entryPart(result?.id ?? '', difference, 'debit'));
      exchange.rows.set(position, -difference);
      continue;
    }
    const moving = transfer && part.account === transfer.named ? transfer.to : undefined;
    const account = moving ?? known.get(part.account);
    const amount = signedAmount(part.amount, line.currency);
    if (!account) bad('account', 'unknown_account', 'no account has this code');
    if (moving && part.tax !== undefined && part.tax !== 'outside') bad('tax', 'tax_code', 'money between your own accounts is outside GST');
    const holds = !moving && account?.role === heldRole;
    const unfit = !moving && account && !holds ? accountProblem(account, part.tax, settings !== undefined) : undefined;
    if (unfit) bad('account', accountCode(unfit), unfit);
    if (holds && account.stopped) bad('account', accountCode(notInUse), notInUse);
    if (!holds && part.held !== undefined) {
      if (accounts.some(({ role }) => role === heldRole)) bad('held', 'bad_parts', 'held goes with the account for money held for customers');
      else problems.push({ ...noRole(heldRole), row: position, column: 'account' });
    }
    if (!holds && namesHeld(part)) bad('from', 'bad_parts', 'from and fromPart go with the account for money held for customers');
    const taking = !drawn && account?.id === foreign?.drawn?.account && amount === foreign?.drawn?.amount;
    const fromGateway = taking ? foreign?.drawn : undefined;
    if (foreign && account?.role === 'gateway_clearing' && !fromGateway) {
      const message = 'one part of a line takes foreign money out of a gateway clearing account. Money put into one is the whole line: a single part with a minus amount';
      bad('account', 'not-built', message);
    }
    if (!amount) {
      bad('amount', 'bad_amount', `an amount is not zero: a sign if any, then digits with the decimals of the currency, ${atMost(line.currency)}`);
      continue;
    }
    total += amount;
    const before = fromGateway ? 0n : toHome(converted);
    if (!fromGateway) converted += amount;
    const after = fromGateway ? fromGateway.value : toHome(converted);
    const soldValue = toHome(sold);
    if (before === undefined || after === undefined || soldValue === undefined) {
      bad('amount', 'too_large', 'the home value of the amount is too large');
      continue;
    }
    const refund = holds ? given.refunds?.get(index) : undefined;
    const value = refund ? -refund.took.home : after - before;
    valued += value;
    if (refund && account) {
      const { from, part: heldPart, amount: back, took, source } = refund;
      refunds.push({ position, from, part: heldPart, amount: back, home: took.home });
      lines.push(...entryPart(account.id, value, 'credit'));
      if (!took.row || !source.taxRow) continue;
      const { direction, code, reason, rate } = source.taxRow;
      const { home } = took.row;
      const negated = ({ net, tax, gross }: Amounts) => ({ net: -net, tax: -tax, gross: -gross });
      const amounts = foreign ? { ...negated(took.row), home: negated(home) } : negated(home);
      rows.push({ position, direction, code, reason, supplyInfo: null, ...amounts, ...(foreign && { rate }) });
      if (!home.tax) continue;
      const missing = missingRoles(holding, 'tax', 'tax_pending');
      if (missing.length) problems.push({ ...noRole(...missing), row: position, column: 'account' });
      lines.push(...entryPart(roles.taxPending?.id ?? '', home.tax, 'credit'), ...entryPart(taxAccount?.id ?? '', -home.tax, 'credit'));
      continue;
    }
    const outsideWhereRegistered = settings && 'outside';
    const answer = holds ? judgeHeld(part, { amount, country, settings }) : undefined;
    if (answer && 'wrong' in answer) {
      problems.push({ ...answer.wrong, row: position });
      continue;
    }
    const taxed = moving ? { ...part, tax: outsideWhereRegistered } : answer ? { ...part, tax: answer.tax } : part;
    const tax = judged(taxed, value, soldValue, position, amount);
    if (tax === undefined) continue;
    if (!account) continue;
    if (fromGateway) {
      drawn = fromGateway;
      if (fromGateway.below) warn(position, belowZero);
      taken.push(fromGateway);
      continue;
    }
    if (answer) {
      held.push({ position, kind: answer.kind, amount, home: value, currency: line.currency });
      if (tax && !roles.taxPending) problems.push({ ...noRole('tax_pending'), row: position, column: 'account' });
      lines.push(...entryPart(account.id, value, 'credit'), ...entryPart(roles.taxPending?.id ?? '', -tax, 'credit'));
    } else lines.push(...entryPart(account.id, value - tax, 'credit'));
    if (taxAccount) lines.push(...entryPart(taxAccount.id, tax, 'credit'));
  }
  if (!problems.length && total !== line.amount) {
    problems.push({ code: 'sum', message: 'the parts do not add up to the amount of the line' });
  }
  if (problems.length) return refused(...problems);
  const share = drawn && line.amount < drawn.amount ? halfDown(drawn.value * line.amount, drawn.amount) : undefined;
  if (share !== undefined && revalued !== undefined) {
    return refused({ code: 'not-built', message: 'paying a document on a line that draws more from a gateway account than arrived is not built yet' });
  }
  const worth = foreign && (foreign.carried ?? share ?? valued + (revalued ?? 0n));
  const carried = foreign?.settle ? foreign.settle(worth!) : worth;
  if (foreign && carried !== undefined) {
    const { clearing, result, currency } = foreign;
    const difference = carried - valued;
    if (difference && !result) {
      return refused(noRole('fx_result'));
    }
    const money = [
      ...entryPart(line.bank, line.amount, 'debit'),
      ...(drawn ? entryPart(drawn.account, drawn.amount, 'credit') : []),
      ...entryPart(clearing, line.amount - (drawn?.amount ?? 0n) - settledAbroad, 'credit'),
    ];
    if (foreign.carried !== undefined || share !== undefined || carried !== worth) {
      exchange.rows.clear();
      if (parts.length === 1 && paid.length) exchange.rows.set(paid[0]!.position, difference);
      else exchange.line = difference;
    }
    const passed = carried - (drawn?.value ?? 0n);
    const home = [...entryPart(clearing, passed, 'debit'), ...lines, ...entryPart(result!, difference, 'credit')];
    lines.splice(0, lines.length, ...money.map((each) => ({ ...each, currency: line.currency })));
    lines.push(...home.map((each) => ({ ...each, currency })));
  }
  lines.push(...settling);
  const sales = rows.some((row) => row.direction === 'sale' && row.gross > 0n);
  const hint = "A customer paying an invoice, or a payout from a payment gateway, is not a new sale, so do not use a sales account. Choose the invoice it pays. For a payout, or for an invoice another system sent, choose the gateway's clearing account.";
  return { lines, rows, paid, exchange, warnings, hints: sales && (invoicesOpen || holding('gateway_clearing')) ? [hint] : [], carried, drawn: taken, held, refunds };
}
