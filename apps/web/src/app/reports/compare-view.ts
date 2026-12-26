import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { CompareCause, CompareFound, CompareLine, CompareLink } from '../../../../../libs/api/src/routes.ts';
import type { Comparison } from './compare-api.ts';

export type Target = { readonly label: string; readonly path: string; readonly query?: Record<string, string> };

const words: Record<CompareCause['what'], (of: string) => string> = {
  uncoded: () => 'Bank lines not coded',
  held: () => 'Held invoices not booked',
  draft: (of) => `Draft bill ${of} is not approved here`,
  unbooked: (of) => `${of} is not in the ledger yet`,
  later: (of) => `${of} was booked after this date`,
  missing: (of) => `${of} is not in the other system`,
};

const size = (amount: string) => amount.replace('-', '');

function target(link: CompareLink, label: string): Target {
  switch (link.to) {
    case 'invoice':
      return { label, path: `/sales/invoices/${link.id}` };
    case 'bill':
      return { label, path: `/purchases/bills/${link.id}` };
    case 'draft':
      return { label, path: `/purchases/bills/drafts/${link.id}` };
    case 'journal':
      return { label, path: `/settings/journals/${link.id}` };
    case 'line':
      return { label, path: '/bank/lines', query: { account: link.account, line: link.id, show: 'all' } };
    case 'lines':
      return { label: 'Lines to code', path: '/bank/lines' };
    case 'held':
      return { label: 'Held invoices', path: '/sales/held' };
  }
}

const opened = (found: readonly CompareFound[]): Target[] =>
  found.flatMap(({ of, link }) => (link ? [target(link, found.length > 1 && of ? of : 'Open it')] : []));

function row(line: CompareLine, decimals: number) {
  const theirs = BigInt(line.theirs);
  const ours = BigInt(line.ours);
  const unexplained = ours - theirs - BigInt(line.explained);
  const figure = (minor: bigint | string) => formatFigure(String(minor), decimals);
  return {
    account: [line.code, line.name].filter(Boolean).join(' '),
    theirs: figure(theirs),
    ours: figure(ours),
    difference: figure(ours - theirs),
    unexplained: figure(unexplained),
    left: unexplained,
    foreign: line.foreign,
    open: line.open.length ? `Open here for exactly that: ${line.open.join(', ')}` : '',
  };
}

export function comparisonView(answer: Comparison) {
  const { decimals } = answer;
  const figure = (minor: bigint | string) => formatFigure(String(minor), decimals);
  const differences = answer.differences.map((line) => row(line, decimals));
  const small = answer.small.map((line) => row(line, decimals));
  const names = new Map(answer.differences.map((line) => [line.code, `${line.code} ${line.name}`]));
  const unexplainedOf = new Map(answer.differences.map((line, at) => [line.code, differences[at]!.left]));
  return {
    agrees: !answer.causes.length && !differences.length && !small.length && !answer.unmatched.length,
    waiting: answer.waiting ? `Bookings not in the ledger yet, and not counted: ${answer.waiting}` : '',
    monthColumn: answer.monthColumn,
    causes: answer.causes.map((cause) => ({
      text: words[cause.what](cause.found.map(({ of }) => of).filter(Boolean).join(' or ')),
      links: opened(cause.found),
      on: [
        ...cause.on.map(({ code, amount }) => `${figure(size(amount))} on ${code}`),
        ...(cause.likely ? [`likely ${figure(size(cause.likely.amount))} on ${cause.likely.code}`] : []),
      ].join(', '),
    })),
    differences,
    small,
    smallSum: small.length ? figure(small.reduce((all, { left }) => all + left, 0n)) : '',
    unmatched: answer.unmatched.map(({ code, name, theirs }) => ({ account: [code, name].filter(Boolean).join(' '), theirs: figure(theirs) })),
    pairs: answer.pairs.map(([first, second]) => {
      const left = unexplainedOf.get(first) ?? 0n;
      return `Nothing here explains ${figure(left < 0n ? -left : left)} between ${names.get(first)} and ${names.get(second)}: look for one entry on those two.`;
    }),
  };
}
