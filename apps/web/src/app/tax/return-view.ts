import { formatDay, formatFigure, numbered } from '../../../../../libs/web/src/format.ts';
import { reportProblem, unsettledNotes } from '../reports/report-texts.ts';
import type { ApiError } from '../api.ts';
import type { Holding, Money, TaxReturnItem, TaxReturnPreview, TaxReturnRecord } from '../../../../../libs/api/src/routes.ts';
import { boxes, codeLabels } from './nz-boxes.ts';

export type Entry = { readonly id: string; readonly date: string; readonly what: string; readonly kind: string; readonly amount: string; readonly bill?: string; readonly line?: { readonly account: string; readonly line: string; readonly show: 'all' } };

export const counted = (number: number, one: string, many: string) => `${number} ${number === 1 ? one : many}`;

export type Box = { readonly number: string; readonly label: string; readonly working: string; readonly amount: string; readonly entries: Entry[] | null };

export type Counted = TaxReturnItem & { original?: string };

const boxed = new Set(boxes.flatMap(({ codes }) => codes ?? []));

export const inBox = ({ code }: { code: string }) => boxed.has(code);

export const unboxedTitle = 'Entries that belong in no box';

export function entryOf(item: Counted, decimals: number, taxOnly = false): Entry {
  const { code, original, document, bankAccountId: account, bankLineId: line } = item;
  return {
    id: item.id,
    date: formatDay(item.date, 0),
    what: document ? `${numbered(document.kind, document.number)}, ${document.party}` : (item.description ?? 'Entry'),
    kind: `${codeLabels[code] ?? code}${original ? `. Late, from the period ending ${formatDay(original, 0)}` : ''}`,
    amount: formatFigure(taxOnly ? item.tax.amount : item.gross.amount, decimals),
    ...(!document && account && line && { line: { account, line, show: 'all' as const } }),
  };
}

export const lateItems = <Item extends TaxReturnItem>(late: readonly { period: { end: string }; items: readonly Item[] }[]) =>
  late.flatMap(({ period, items }) => items.map((item) => ({ ...item, original: period.end })));

export function boxViews(figures: Record<string, Money>, counting: readonly Counted[], decimals: number): Box[] {
  return boxes.map(({ number, label, codes, taxOnly, working }) => ({
    number,
    label,
    working: working ?? '',
    amount: formatFigure(figures[number]!.amount, decimals),
    entries: codes ? counting.filter((item) => codes.includes(item.code)).map((item) => entryOf(item, decimals, taxOnly)) : null,
  }));
}

const holds = {
  refused: 'refused by the ledger',
  conflicted: 'differs from what the ledger holds',
  pending: 'on the way to the ledger, nothing to press',
};

export const holdingLines = (holding: Holding[]) => holding.map(({ what, date, state }) => `${what}, ${formatDay(date, 0)}: ${holds[state]}`);

export function resultWords({ amount, currency }: Money, decimals: number): string {
  const toPay = BigInt(amount);
  if (toPay === 0n) return 'Nothing to pay.';
  return `${toPay < 0n ? 'Refund' : 'To pay'}: ${formatFigure(String(toPay < 0n ? -toPay : toPay), decimals)} ${currency}`;
}

export function returnView(report: TaxReturnPreview, decimals: number, today: string) {
  const { period, currency, lines, unclaimed, unfiled, uncodedLines } = report;
  const late = lateItems(report.late);
  const counting = [...lines, ...late.filter((item) => item.included)];
  const leftOut = (advice: (typeof late)[number]['advice']) => late.filter((item) => !item.included && item.advice === advice);
  const entry = (item: Counted): Entry => entryOf(item, decimals);
  const rounding = BigInt(report.rounding.amount);
  return {
    id: report.id,
    title: `${formatDay(period.start, 0)} to ${formatDay(period.end, 0)}. Due ${formatDay(period.due, 0)}.`,
    end: period.end,
    moved: report.moved,
    running: period.end >= today ? 'This period has not ended, so the figures will change.' : '',
    empty: counting.length === 0 ? 'Nothing booked in this period.' : '',
    result: resultWords(report.toPay, decimals),
    boxes: boxViews(report.boxes, counting, decimals),
    rounding: rounding === 0n ? '' : `Box 15 differs from the GST of the lines by ${formatFigure(report.rounding.amount, decimals)}, from rounding.`,
    warnings: report.warnings.map(({ message }) => message),
    unsettled: unsettledNotes(report.unsettled, 'these figures', ''),
    holding: holdingLines(report.holding),
    holdingMore: report.unsettled.count > report.holding.length ? `The first ${report.holding.length} of ${report.unsettled.count} are listed.` : '',
    heldBack:
      unclaimed.length === 0
        ? ''
        : `${counted(unclaimed.length, 'purchase is', 'purchases are')} left out until a tax invoice is recorded, so the GST credit may be higher than shown.`,
    uncoded: uncodedLines === 0 ? '' : `${counted(uncodedLines, 'bank line', 'bank lines')} up to ${formatDay(period.end, 0)} ${uncodedLines === 1 ? 'is' : 'are'} not coded, so not in these figures.`,
    aside: [
      {
        title: `${counted(unclaimed.length, 'purchase', 'purchases')} without a tax invoice, in no box`,
        entries: unclaimed.map((item): Entry => ({ ...entry(item), ...(item.document?.kind === 'bill' && { bill: item.document.id }) })),
        total: unclaimed.length,
      },
      {
        title: `${counted(unfiled.count, 'entry', 'entries')} from earlier periods not recorded as filed`,
        help: 'They are not in this return. Show the period each one is dated in and record its return. Periods filed before these books are recorded here under Returns filed in the old system.',
        entries: unfiled.items.map((item) => entry(item)),
        total: unfiled.count,
      },
      ...[
        { items: leftOut('amend'), one: 'amend the return it belongs to', many: 'amend the returns they belong to' },
        { items: leftOut('reason_needed'), one: 'this screen cannot yet give the reason needed to count it, so it is in no return: ask Inland Revenue, or your accountant if you have one, how to include it', many: 'this screen cannot yet give the reason needed to count them, so they are in no return: ask Inland Revenue, or your accountant if you have one, how to include them' },
        { items: leftOut('include'), one: 'left out by choice', many: 'left out by choice' },
      ].map(({ items, one, many }) => ({
        title: `${counted(items.length, 'late entry', 'late entries')} in no box: ${items.length === 1 ? one : many}`,
        entries: items.map((item) => entry(item)),
        total: items.length,
      })),
      {
        title: unboxedTitle,
        entries: counting.filter((item) => !inBox(item)).map((item) => entry(item)),
        total: counting.filter((item) => !inBox(item)).length,
      },
    ].filter(({ total }) => total > 0),
  };
}

export function alreadyRecorded(error: ApiError, returns: readonly TaxReturnRecord[], asked: string | undefined) {
  if (!error.details.some(({ code }) => code === 'filed')) return undefined;
  return { id: returns.find(({ period }) => period.end === asked)?.id };
}

export function returnProblem(error: ApiError): string {
  const refused = (given: string) => error.details.some(({ code }) => code === given);
  if (refused('not-registered')) return 'The business is not registered for GST, so there is no return. Record the registration under Settings, GST.';
  if (refused('filed')) return 'A return for this period is already recorded. It is listed under Recorded returns.';
  if (refused('period')) return 'No GST period ends on that day. Choose the last day of a period, or leave the date empty for the latest one.';
  if (refused('not-built')) return 'This return cannot be worked out here yet: something in the GST registration, or the currency, is not built. The person who runs the server has the registration.';
  if (refused('unknown-tax-code')) return 'An entry has a GST code this return does not know. Ask the person who runs the server.';
  return reportProblem(error);
}
