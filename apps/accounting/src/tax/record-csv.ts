import type { Money, TaxReturn, TaxReturnItem } from '../../../../libs/api/src/routes.ts';
import { writeCsv, type Cell } from '../csv.ts';
import { formatAmount } from '../money.ts';

export const recordHeader = ['row', 'box', 'value', 'period start', 'period end', 'late reason', 'date', 'code', 'net', 'tax', 'gross',
  'currency', 'document kind', 'number', 'party', 'description', 'entry id', 'document id', 'bank line id', 'late reason given by'] as const;

type Named = Partial<Record<(typeof recordHeader)[number], Cell>>;

const amount = ({ amount, currency }: Money): Cell => ({ number: formatAmount(BigInt(amount), currency) });

const line = (cells: Named): Cell[] => recordHeader.map((name) => cells[name] ?? '');

function entry(row: string, item: TaxReturnItem, cells: Named = {}): Cell[] {
  return line({
    ...cells,
    row,
    date: item.date,
    code: item.code,
    net: amount(item.net),
    tax: amount(item.tax),
    gross: amount(item.gross),
    currency: item.gross.currency,
    'document kind': item.document?.kind ?? '',
    number: item.document?.number ?? '',
    party: item.document?.party ?? '',
    description: item.description ?? '',
    'entry id': item.id,
    'document id': item.document?.id ?? '',
    'bank line id': item.bankLineId ?? '',
  });
}

export function recordRows(record: TaxReturn): Cell[][] {
  const { version, state, changeOnly, period, filedOn, requestedOn, decidedOn, reference, note, boxes, lines, late } = record;
  const dates = { 'period start': period.start, 'period end': period.end };
  const facts = Object.entries({
    version: String(version), state, 'change only': changeOnly ? 'yes' : 'no', 'filed on': filedOn, 'requested on': requestedOn, 'decided on': decidedOn, reference, note,
  });
  return [
    ...facts.map(([name, value]) => line({ ...dates, row: name, value: value ?? '' })),
    ...Object.entries(boxes ?? {}).map(([box, value]) =>
      line({ ...dates, row: 'box', box, value: amount(value), currency: value.currency })),
    ...lines.map((item) => entry('entry', item, dates)),
    ...late.flatMap((group) =>
      group.items.map((item) =>
        entry('late entry', item, {
          'period start': group.period.start,
          'period end': group.period.end,
          'late reason': item.reason ?? '',
          'late reason given by': item.reasonBy ?? '',
        }))),
  ];
}

export const taxReturnCsv = (record: TaxReturn): string => writeCsv([...recordHeader], recordRows(record));
