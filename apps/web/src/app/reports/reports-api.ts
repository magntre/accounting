import { ApiError, type Api } from '../api.ts';
import { ages } from './owed-view.ts';
import { dayAsked } from './report-texts.ts';
import { headings, likely } from './reconciliation-view.ts';
import { routes, type BankReconciliation, type ReconciledRecord, type AccountBalance, type AccountLine, type AccountLinesPage, type BalanceSheet, type CashMonths, type CashSide, type Converted, type Figure, type FxPosition, type FxPositionRow, type Money, type NewYearEndLine, type NewYearEndVersion, type Owed, type OwedDocument, type OwedSide, type PartyTotals, type PartyTotalsSide, type ProfitAndLoss, type StatementLine, type StatementSection, type TrialBalance, type TrialBalanceAccount, type TrialBalanceTotal, type Unconverted, type YearEnd, type YearEndBox, type YearEndPage } from '../../../../../libs/api/src/routes.ts';

const isMoney = (value: Money | undefined, currency: string) => typeof value?.amount === 'string' && /^-?\d{1,30}$/.test(value.amount) && value.currency === currency;

const isPlaces = (value: unknown) => value === null || [0, 1, 2, 3, 4].includes(value as number);

const isText = (value: unknown) => value === null || typeof value === 'string';

const isAccount = (row: TrialBalanceAccount) =>
  isText(row?.code) && isText(row.name) && typeof row.ledgerKey === 'string' && typeof row.currency === 'string' && isPlaces(row.decimals) && [row.debit, row.credit].every((money) => money === null || isMoney(money, row.currency));

const isTotal = (total: TrialBalanceTotal) =>
  typeof total?.currency === 'string' && isPlaces(total.decimals) && isMoney(total.debits, total.currency) && isMoney(total.credits, total.currency) && [true, false, null].includes(total.balanced);

const isReport = (body: Partial<TrialBalance>, date: string) =>
  body.date === date &&
  typeof body.currency === 'string' &&
  typeof body.oneMoment === 'boolean' &&
  typeof body.final === 'boolean' &&
  typeof body.lockedThrough === 'string' &&
  typeof body.unsettled?.count === 'number' &&
  Array.isArray(body.unsettled.postings) &&
  Array.isArray(body.accounts) &&
  body.accounts.every(isAccount) &&
  Array.isArray(body.totals) &&
  body.totals.every(isTotal) &&
  body.accounts.every((row) => body.totals!.some((total) => total.currency === row.currency));

export const trialBalanceExport = (date: string) => `/${routes.trialBalanceExport}?date=${encodeURIComponent(date)}`;

export async function trialBalance(api: Api, date: string): Promise<TrialBalance> {
  const body = (await api.get(`/${routes.trialBalance}?date=${encodeURIComponent(date)}`)) as Partial<TrialBalance> | undefined;
  if (!body || !isReport(body, date)) throw new ApiError(502, 'bad_answer', '');
  return body as TrialBalance;
}

export type LinesAsked = { readonly code: string; readonly from: string; readonly to: string };

const linesQuery = ({ code, from, to }: LinesAsked) => new URLSearchParams({ code, from, to }).toString();

const isSide = (money: Money | null) => money === null || (typeof money?.currency === 'string' && isMoney(money, money.currency));

const isDocument = (given: AccountLine['documents'][number]) => [given?.kind, given?.number, given?.party].every((text) => typeof text === 'string');

const isLine = (line: AccountLine) =>
  typeof line?.date === 'string' && typeof line.entryId === 'string' && typeof line.key === 'string' && isText(line.kind) && isText(line.description) && Array.isArray(line.documents) && line.documents.every(isDocument) && isPlaces(line.decimals) && isSide(line.debit) && isSide(line.credit);

const isBalances = (held: AccountBalance[] | null | undefined) =>
  held === null || (Array.isArray(held) && held.every((sides) => isPlaces(sides?.decimals) && isSide(sides.debit) && isSide(sides.credit)));

const isPage = (body: Partial<AccountLinesPage>, { code, from, to }: LinesAsked) =>
  body.account?.code === code &&
  typeof body.account.name === 'string' &&
  body.from === from &&
  body.to === to &&
  typeof body.final === 'boolean' &&
  typeof body.lockedThrough === 'string' &&
  typeof body.changedWhileReading === 'boolean' &&
  isBalances(body.balanceBefore) &&
  isBalances(body.balanceAtEnd) &&
  typeof body.unsettled?.count === 'number' &&
  Array.isArray(body.unsettled.postings) &&
  (body.next === null || typeof body.next === 'string') &&
  Array.isArray(body.lines) &&
  body.lines.every(isLine);

export const accountLinesExport = (asked: LinesAsked) => `/${routes.accountLinesExport}?${linesQuery(asked)}`;

export const generalLedgerExport = ({ from, to }: Pick<LinesAsked, 'from' | 'to'>) => `/${routes.generalLedgerExport}?${new URLSearchParams({ from, to })}`;

export async function accountLines(api: Api, asked: LinesAsked, next?: string): Promise<AccountLinesPage> {
  const page = next === undefined ? '' : `&page=${encodeURIComponent(next)}`;
  const body = (await api.get(`/${routes.accountLines}?${linesQuery(asked)}${page}`)) as Partial<AccountLinesPage> | undefined;
  if (!body || !isPage(body, asked)) throw new ApiError(502, 'bad_answer', '');
  return body as AccountLinesPage;
}

export type ProfitAsked = { readonly from: string; readonly to: string; readonly compare: boolean; readonly byMonth?: boolean };

const profitQuery = ({ from, to, compare, byMonth }: ProfitAsked) =>
  new URLSearchParams({ ...(from || to ? { from, to } : {}), compare: String(compare), ...(byMonth ? { byMonth: 'true' } : {}) }).toString();

const isFigure = (figure: Figure | undefined, currency: string) =>
  !!figure && isMoney(figure.amount, currency) && [figure.earlier, figure.change].every((money) => money === null || isMoney(money, currency));

const isStatementLine = (line: StatementLine, currency: string) =>
  typeof line?.name === 'string' &&
  isFigure(line, currency) &&
  Array.isArray(line.accounts) &&
  line.accounts.every((account) => typeof account?.code === 'string' && typeof account.name === 'string' && isFigure(account, currency));

const isSection = (section: StatementSection, currency: string) =>
  typeof section?.key === 'string' && isFigure(section, currency) && Array.isArray(section.lines) && section.lines.every((line) => isStatementLine(line, currency));

const isUnconverted = (row: Unconverted) =>
  typeof row?.code === 'string' && typeof row.name === 'string' && typeof row.currency === 'string' && isPlaces(row.decimals) && [row.debit, row.credit].every((money) => money === null || isMoney(money, row.currency));

const isConverted = (row: Converted, home: string) =>
  isUnconverted(row) && isMoney(row.value, home) && typeof row.rate === 'string' && !!dayAsked(row.rateDate) && (row.quote === 'home_per_foreign' || row.quote === 'foreign_per_home');

const isProfit = (body: Partial<ProfitAndLoss>, { from, to }: ProfitAsked) => {
  const currency = body.currency;
  return (
    Number.isInteger(body.uncoded) &&
    (from || to ? body.from === from && body.to === to : !!dayAsked(body.from) && !!dayAsked(body.to)) &&
    typeof currency === 'string' &&
    isPlaces(body.decimals) &&
    (body.comparedWith === null || typeof body.comparedWith?.from === 'string') &&
    typeof body.oneMoment === 'boolean' &&
    typeof body.final === 'boolean' &&
    typeof body.changedWhileReading === 'boolean' &&
    typeof body.unsettled?.count === 'number' &&
    Array.isArray(body.unsettled.postings) &&
    Array.isArray(body.sections) &&
    body.sections.every((section) => isSection(section, currency)) &&
    [body.grossProfit, body.netProfit, body.netProfitAfterTax].every((figure) => isFigure(figure, currency)) &&
    Array.isArray(body.unconverted) &&
    body.unconverted.every(isUnconverted) &&
    hasMonths(body as ProfitAndLoss, currency)
  );
};

const hasMonths = ({ months, sections, grossProfit, netProfit, netProfitAfterTax }: ProfitAndLoss, currency: string) => {
  if (!Array.isArray(months) || !months.every((month) => !!dayAsked(month?.from) && !!dayAsked(month.to))) return false;
  if (!months.length) return true;
  const lines = sections.flatMap((section) => section.lines);
  const figures = [...sections, ...lines, ...lines.flatMap((line) => line.accounts), grossProfit, netProfit, netProfitAfterTax];
  return figures.every((figure) => figure.months?.length === months.length && figure.months.every((money) => isMoney(money, currency)));
};

export const profitExport = (asked: ProfitAsked) => `/${routes.profitAndLossExport}?${profitQuery(asked)}`;

export async function profitAndLoss(api: Api, asked: ProfitAsked): Promise<ProfitAndLoss> {
  const body = (await api.get(`/${routes.profitAndLoss}?${profitQuery(asked)}`)) as Partial<ProfitAndLoss> | undefined;
  if (!body || !isProfit(body, asked)) throw new ApiError(502, 'bad_answer', '');
  return body as ProfitAndLoss;
}

export type SheetAsked = { readonly date: string; readonly compare: boolean };

const sheetQuery = ({ date, compare }: SheetAsked) => new URLSearchParams({ date, compare: String(compare) }).toString();

const isSheet = (body: Partial<BalanceSheet>, { date }: SheetAsked) => {
  const currency = body.currency;
  return (
    Number.isInteger(body.uncoded) &&
    body.date === date &&
    typeof currency === 'string' &&
    isPlaces(body.decimals) &&
    isText(body.comparedWith) &&
    typeof body.oneMoment === 'boolean' &&
    typeof body.final === 'boolean' &&
    typeof body.changedWhileReading === 'boolean' &&
    typeof body.unsettled?.count === 'number' &&
    Array.isArray(body.unsettled.postings) &&
    Array.isArray(body.sections) &&
    body.sections.every((section) => isSection(section, currency)) &&
    isFigure(body.difference, currency) &&
    Array.isArray(body.converted) &&
    body.converted.every((row) => isConverted(row, currency)) &&
    Array.isArray(body.unconverted) &&
    body.unconverted.every(isUnconverted)
  );
};

export const balanceSheetExport = (asked: SheetAsked) => `/${routes.balanceSheetExport}?${sheetQuery(asked)}`;

export async function balanceSheet(api: Api, asked: SheetAsked): Promise<BalanceSheet> {
  const body = (await api.get(`/${routes.balanceSheet}?${sheetQuery(asked)}`)) as Partial<BalanceSheet> | undefined;
  if (!body || !isSheet(body, asked)) throw new ApiError(502, 'bad_answer', '');
  return body as BalanceSheet;
}

const isMonies = (currency: string, ...monies: Money[]) => monies.every((money) => isMoney(money, currency));

export type PartyTotalsAsked = { readonly from: string; readonly to: string };

const partyQuery = ({ from, to }: PartyTotalsAsked) => (from || to ? `?${new URLSearchParams({ from, to })}` : '');

const isPartySide = (side: PartyTotalsSide | undefined, currency: string) =>
  !!side &&
  Array.isArray(side.rows) &&
  side.rows.every((row) => isText(row?.name) && isMonies(currency, row.period, row.year)) &&
  isMonies(currency, side.total?.period as Money, side.total?.year as Money);

const isPartyTotals = (body: Partial<PartyTotals>, { from, to }: PartyTotalsAsked) =>
  (from || to ? body.from === from && body.to === to : !!dayAsked(body.from) && !!dayAsked(body.to)) &&
  !!dayAsked(body.yearFrom) &&
  typeof body.currency === 'string' &&
  isPlaces(body.decimals) &&
  typeof body.final === 'boolean' &&
  typeof body.unsettled?.count === 'number' &&
  Array.isArray(body.unsettled.postings) &&
  Array.isArray(body.unconverted) &&
  isPartySide(body.sales, body.currency) &&
  isPartySide(body.spending, body.currency);

export const partyTotalsExport = (asked: PartyTotalsAsked) => `/${routes.partyTotalsExport}${partyQuery(asked)}`;

export async function partyTotals(api: Api, asked: PartyTotalsAsked): Promise<PartyTotals> {
  const body = (await api.get(`/${routes.partyTotals}${partyQuery(asked)}`)) as Partial<PartyTotals> | undefined;
  if (!body || !isPartyTotals(body, asked)) throw new ApiError(502, 'bad_answer', '');
  return body as PartyTotals;
}

export type CashAsked = PartyTotalsAsked;

const isColumns = (currency: string, length: number, monies: Money[] | undefined) => Array.isArray(monies) && monies.length === length && isMonies(currency, ...monies);

const isCashSide = (side: CashSide | undefined, currency: string, length: number) =>
  !!side &&
  Array.isArray(side.rows) &&
  side.rows.every((row) => typeof row?.code === 'string' && typeof row.name === 'string' && isColumns(currency, length, row.months) && isMonies(currency, row.total)) &&
  isColumns(currency, length, side.total?.months) &&
  isMonies(currency, side.total?.total as Money);

function isCashMonths(body: Partial<CashMonths>, { from, to }: CashAsked): boolean {
  if (!Array.isArray(body.months) || !body.months.length || !body.months.every((month) => dayAsked(month?.from) && dayAsked(month.to))) return false;
  const columns = body.months.length;
  return (
    (from || to ? body.from === from && body.to === to : !!dayAsked(body.from) && !!dayAsked(body.to)) &&
    typeof body.currency === 'string' &&
    isPlaces(body.decimals) &&
    typeof body.final === 'boolean' &&
    typeof body.changedWhileReading === 'boolean' &&
    Number.isInteger(body.uncoded) &&
    typeof body.unsettled?.count === 'number' &&
    Array.isArray(body.unsettled.postings) &&
    Array.isArray(body.unconverted) &&
    Array.isArray(body.accounts) &&
    body.accounts.every((account) => typeof account?.name === 'string') &&
    isColumns(body.currency, columns, body.start) &&
    isColumns(body.currency, columns, body.opened) &&
    isColumns(body.currency, columns, body.between) &&
    isColumns(body.currency, columns, body.exchanged) &&
    isColumns(body.currency, columns, body.end) &&
    isCashSide(body.moneyIn, body.currency, columns) &&
    isCashSide(body.moneyOut, body.currency, columns)
  );
}

export const cashMonthsExport = (asked: CashAsked) => `/${routes.cashMonthsExport}${partyQuery(asked)}`;

export async function cashMonths(api: Api, asked: CashAsked): Promise<CashMonths> {
  const body = (await api.get(`/${routes.cashMonths}${partyQuery(asked)}`)) as Partial<CashMonths> | undefined;
  if (!body || !isCashMonths(body, asked)) throw new ApiError(502, 'bad_answer', '');
  return body as CashMonths;
}

const isOwedDocument = (document: OwedDocument) =>
  typeof document?.id === 'string' &&
  typeof document.number === 'string' &&
  typeof document.date === 'string' &&
  isText(document.dueDate) &&
  ages.some(({ key }) => key === document.age) &&
  typeof document.currency === 'string' &&
  isPlaces(document.decimals) &&
  isMonies(document.currency, document.total, document.paid, document.owing, document.notBooked);

const isOwedSide = (side: OwedSide | undefined) =>
  !!side &&
  isText(side.code) &&
  Array.isArray(side.contacts) &&
  side.contacts.every((contact) => typeof contact?.name === 'string' && Array.isArray(contact.documents) && contact.documents.every(isOwedDocument)) &&
  Array.isArray(side.totals) &&
  side.totals.every((total) => typeof total?.currency === 'string' && isPlaces(total.decimals) && isMonies(total.currency, ...ages.map(({ key }) => total[key]), total.owing, total.notBooked)) &&
  Array.isArray(side.control) &&
  side.control.every((held) => typeof held?.currency === 'string' && isPlaces(held.decimals) && isMonies(held.currency, held.ledger, held.documents, held.difference)) &&
  side.contacts.every((contact) => contact.documents.every((document) => side.totals.some((total) => total.currency === document.currency))) &&
  (side.notInBooks ?? []).every((each) => [each?.id, each?.number, each?.party].every((value) => typeof value === 'string') && isPlaces(each.decimals) && isMoney(each.total, each.total?.currency));

export const owedExport = (date: string) => `/${routes.owedExport}?date=${encodeURIComponent(date)}`;

export async function owed(api: Api, date: string): Promise<Owed> {
  const body = (await api.get(`/${routes.owed}?date=${encodeURIComponent(date)}`)) as Partial<Owed> | undefined;
  const sound = body?.date === date && typeof body.oneMoment === 'boolean' && typeof body.final === 'boolean' && typeof body.unsettled?.count === 'number' && Array.isArray(body.unsettled.postings) && isOwedSide(body.receivable) && isOwedSide(body.payable);
  if (!sound) throw new ApiError(502, 'bad_answer', '');
  return body as Owed;
}

const isBox = (box: YearEndBox, currency: string) =>
  typeof box?.box === 'string' &&
  typeof box.name === 'string' &&
  (box.amount === null || isMoney(box.amount, currency)) &&
  Array.isArray(box.accounts) &&
  box.accounts.every((account) => typeof account?.code === 'string' && typeof account.name === 'string' && isMoney(account.amount, currency));

const isYearEnd = (body: Partial<YearEnd>, to: string) => {
  const currency = body.currency;
  return (
    (to ? body.to === to : !!dayAsked(body.to)) &&
    !!dayAsked(body.from) &&
    typeof currency === 'string' &&
    isPlaces(body.decimals) &&
    typeof body.form?.name === 'string' &&
    typeof body.form.edition === 'string' &&
    typeof body.oneMoment === 'boolean' &&
    typeof body.final === 'boolean' &&
    typeof body.changedWhileReading === 'boolean' &&
    typeof body.unsettled?.count === 'number' &&
    Array.isArray(body.unsettled.postings) &&
    Array.isArray(body.boxes) &&
    body.boxes.every((box) => isBox(box, currency)) &&
    Array.isArray(body.typed) &&
    body.typed.every((line) => [line?.id, line?.box, line?.label].every((text) => typeof text === 'string') && isMoney(line.amount, currency)) &&
    typeof body.exceptional?.box === 'string' &&
    Array.isArray(body.exceptional.accounts) &&
    body.exceptional.accounts.every((held) => [held?.code, held?.name, held?.box].every((text) => typeof text === 'string') && isMoney(held.amount, currency)) &&
    Array.isArray(body.checks) &&
    body.checks.every((check) => (check?.key === 'profit' || check?.key === 'balance') && isMoney(check.difference, currency)) &&
    Array.isArray(body.look) &&
    body.look.every((look) => typeof look?.key === 'string') &&
    (body.foreign === null || (Array.isArray(body.foreign) && body.foreign.every((row) => isPosition(row, currency)))) &&
    Array.isArray(body.unconverted) &&
    body.unconverted.every(isUnconverted)
  );
};

export async function addYearEndLine(api: Api, line: NewYearEndLine): Promise<void> {
  await api.post(`/${routes.yearEndLines}`, line);
}

export async function removeYearEndLine(api: Api, id: string): Promise<void> {
  await api.post(`/${routes.yearEndLineRemovals}`, { id });
}

export async function markYearEndFinal(api: Api, version: NewYearEndVersion): Promise<void> {
  await api.post(`/${routes.yearEndVersions}`, version);
}

export async function takeBackYearEndFinal(api: Api, id: string): Promise<void> {
  await api.post(`/${routes.yearEndTakeBacks}`, { id });
}

export const yearEndVersionExport = (to: string, version: string) => `${yearEndExport(to)}&version=${encodeURIComponent(version)}`;

export const yearEndExport = (to: string) => `/${routes.yearEndExport}?to=${encodeURIComponent(to)}`;

export async function yearEndReport(api: Api, to: string): Promise<YearEndPage> {
  const query = to ? `?to=${encodeURIComponent(to)}` : '';
  const body = (await api.get(`/${routes.yearEnd}${query}`)) as Partial<YearEndPage> | undefined;
  if (!body || !isYearEnd(body, to) || ![body.kept?.versions, body.kept?.changed, body.kept?.moved, body.kept?.holding].every(Array.isArray)) throw new ApiError(502, 'bad_answer', '');
  return body as YearEndPage;
}

const isPosition = (row: FxPositionRow, home: string) =>
  ['account', 'receivable', 'payable'].includes(row?.kind) &&
  [row.code, row.name, row.currency, row.rate, row.rateDate, row.source].every((text) => typeof text === 'string') &&
  (row.quote === 'home_per_foreign' || row.quote === 'foreign_per_home') &&
  isPlaces(row.decimals) &&
  isMoney(row.balance, row.currency) &&
  isMonies(home, row.carried, row.value, row.difference);

export const fxPositionExport = (date: string) => `/${routes.fxPositionExport}?date=${encodeURIComponent(date)}`;

export async function fxPosition(api: Api, date: string): Promise<FxPosition> {
  const body = (await api.get(`/${routes.fxPosition}?date=${encodeURIComponent(date)}`)) as Partial<FxPosition> | undefined;
  const home = body?.currency;
  const sound =
    body?.date === date &&
    typeof home === 'string' &&
    typeof body.unsettled?.count === 'number' &&
    Array.isArray(body.unsettled.postings) &&
    isText(body.closedThrough) &&
    isMoney(body.difference, home) &&
    Array.isArray(body.rows) &&
    body.rows.every((row) => isPosition(row, home));
  if (!sound) throw new ApiError(502, 'bad_answer', '');
  return body as FxPosition;
}

export type ReconciliationAsked = { readonly account: string; readonly date: string; readonly statement?: string };

export type ReconciledAsked = { readonly account: string; readonly date: string; readonly statement: string; readonly books: string };

export async function markBankReconciled(api: Api, asked: ReconciledAsked): Promise<void> {
  await api.post(`/${routes.bankReconciled}`, asked);
}

export async function takeBackBankReconciled(api: Api, id: string): Promise<void> {
  await api.post(`/${routes.bankReconciledTakeBacks}`, { id });
}

const reconciliationQuery = ({ account, date, statement }: ReconciliationAsked) => new URLSearchParams({ account, date, ...(statement === undefined ? {} : { statement }) }).toString();

const isReconciledRecord = (record: Partial<ReconciledRecord> | undefined, currency: string) =>
  typeof record?.id === 'string' &&
  !!dayAsked(record.date) &&
  typeof record.by === 'string' &&
  !Number.isNaN(Date.parse(record.at ?? '')) &&
  isMoney(record.statement, currency) &&
  isMoney(record.books, currency) &&
  (record.changed === null || (typeof record.changed?.lines === 'boolean' && (record.changed.books === null || isMoney(record.changed.books, currency))));

const isReconciliation = (body: Partial<BankReconciliation>, { account, date }: ReconciliationAsked): body is BankReconciliation => {
  const currency = body.currency;
  return (
    body.account?.id === account &&
    typeof body.account.code === 'string' &&
    typeof body.account.label === 'string' &&
    body.date === date &&
    typeof currency === 'string' &&
    isPlaces(body.decimals) &&
    isText(body.closedThrough) &&
    isText(body.newestLine) &&
    typeof body.unsettled?.count === 'number' &&
    Array.isArray(body.unsettled.postings) &&
    Array.isArray(body.causes) &&
    body.causes.every((cause) => Object.hasOwn(likely, cause)) &&
    (body.statement === null || isMoney(body.statement?.amount, currency)) &&
    [body.difference, body.unexplained].every((money) => money === null || isMoney(money, currency)) &&
    (body.opening === null || (!!dayAsked(body.opening?.date) && isMoney(body.opening?.amount, currency))) &&
    isMoney(body.books, currency) &&
    (body.reconciled === null || isReconciledRecord(body.reconciled, currency)) &&
    Array.isArray(body.groups) &&
    body.groups.every((group) => Object.hasOwn(headings, group?.why) && isMoney(group?.total, currency) && Array.isArray(group.items) && group.items.every((item) => !!dayAsked(item?.date) && typeof item.description === 'string' && isMoney(item.amount, currency)))
  );
};

export const bankReconciliationExport = (asked: ReconciliationAsked) => `/${routes.bankReconciliationExport}?${reconciliationQuery(asked)}`;

export async function bankReconciliation(api: Api, asked: ReconciliationAsked): Promise<BankReconciliation> {
  const body = (await api.get(`/${routes.bankReconciliation}?${reconciliationQuery(asked)}`)) as Partial<BankReconciliation> | undefined;
  if (!body || !isReconciliation(body, asked)) throw new ApiError(502, 'bad_answer', '');
  return body;
}
