import type { FxPosition, FxPositionKind, FxPositionRow, Money } from '../../../../../libs/api/src/routes.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { shortRate } from '../bank/coding-texts.ts';
import { closedNote, figure, unsettledNotes } from './report-texts.ts';

const headings: Record<FxPositionKind, string> = { account: 'Money held', receivable: 'Owed to you', payable: 'You owe' };

function outcome({ amount }: Money, decimals: number): string {
  const value = BigInt(amount);
  const size = formatFigure(String(value < 0n ? -value : value), decimals);
  return value === 0n ? size : `${size} ${value > 0n ? 'gain' : 'loss'}`;
}

function row(given: FxPositionRow, home: string, decimals: number) {
  const [one, other] = given.quote === 'home_per_foreign' ? [given.currency, home] : [home, given.currency];
  return {
    key: `${given.kind} ${given.code} ${given.currency}`,
    name: `${given.code} ${given.name}`,
    balance: `${figure(given.balance, given.decimals)} ${given.currency}`,
    carried: figure(given.carried, decimals),
    rate: `1 ${one} = ${shortRate(given.rate)} ${other}`,
    from: `${formatDay(given.rateDate, 0)}, ${given.source}`,
    value: figure(given.value, decimals),
    difference: outcome(given.difference, decimals),
  };
}

function total({ difference, currency }: FxPosition, decimals: number): string {
  const value = BigInt(difference.amount);
  if (value === 0n) return 'No gain or loss in all.';
  const size = formatFigure(String(value < 0n ? -value : value), decimals);
  return `In all, a ${value > 0n ? 'gain' : 'loss'} of ${size} ${currency} against what was booked, at these rates.`;
}

export function fxPositionView(report: FxPosition, decimals: number) {
  const { refused, waiting } = unsettledNotes(report.unsettled);
  return {
    title: `As at the end of ${formatDay(report.date, 0)}. Nothing is booked, and the figures move with the rate.`,
    warnings: refused ? [refused] : [],
    waiting,
    closed: closedNote(report),
    home: report.currency,
    total: report.rows.length ? total(report, decimals) : '',
    groups: (Object.keys(headings) as FxPositionKind[])
      .map((kind) => ({ kind, heading: headings[kind], rows: report.rows.filter((each) => each.kind === kind).map((each) => row(each, report.currency, decimals)) }))
      .filter((group) => group.rows.length),
  };
}
