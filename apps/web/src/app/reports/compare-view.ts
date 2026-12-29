import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { unrealisedLine, type CompareCause, type CompareEntries, type CompareFound, type CompareLine, type CompareLink } from '../../../../../libs/api/src/routes.ts';
import type { Comparison } from './compare-api.ts';

export type Target = { readonly label: string; readonly path: string; readonly query?: Record<string, string>; readonly after?: string };

const words: Record<CompareCause['what'], (of: string) => string> = {
  uncoded: () => 'Bank lines not coded',
  held: () => 'Held invoices not booked',
  draft: (of) => `Draft bill ${of} is not approved here`,
  unbooked: (of) => `${of} is not in the ledger yet`,
  later: (of) => `${of} was booked after this date`,
  missing: (of) => `${of} is not in the other system`,
};

const perhapsMissing = (of: string) => `${of} may not be in the other system`;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const size = (amount: string) => amount.replace('-', '');

const dated = (text: string) => text.replace(/(?<= of )\d{4}-\d{2}-\d{2}(?= or |$)/g, (date) => formatDay(date, 0));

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
  found.flatMap(({ of, link }) => (link ? [target(link, found.length > 1 && of ? dated(of) : 'Open it')] : []));

function entries(codes: string | null, account: string, date: string, ours: ReadonlyMap<string, string>) {
  const members = codes?.split(' + ') ?? [];
  return members.map((code) => ({
    label: members.length > 1 ? [code, ours.get(code)].filter(Boolean).join(' ') : account,
    query: { account: code, from: `${date.slice(0, 8)}01`, to: date, back: 'compare' },
  }));
}

function row(line: CompareLine, decimals: number, date: string, named: ReadonlyMap<string, string>) {
  const theirs = BigInt(line.theirs);
  const ours = BigInt(line.ours);
  const unexplained = ours - theirs - BigInt(line.explained);
  const figure = (minor: bigint | string) => formatFigure(String(minor), decimals);
  const account = [line.code, line.name].filter(Boolean).join(' ');
  return {
    account,
    entries: entries(line.code, account, date, named),
    theirs: figure(theirs),
    ours: figure(ours),
    difference: figure(ours - theirs),
    unexplained: figure(unexplained),
    left: unexplained,
    foreign: line.foreign,
    open: line.open.map(({ of, link, paidOn }): Target => ({
      ...target(link, dated(of)),
      ...(paidOn && { after: `, with a payment on ${formatDay(paidOn, 0)}, after this day` }),
    })),
  };
}

export function monthGuess({ monthColumn, differences }: Comparison, found: CompareEntries | undefined): boolean {
  if (!monthColumn || !found) return monthColumn;
  const paired = new Map(found.accounts.map(({ code, explained }) => [code, explained]));
  const left = differences.filter(({ code, ours, theirs, explained }) => BigInt(ours) - BigInt(theirs) !== BigInt((code === null ? undefined : paired.get(code)) ?? explained));
  return left.length * 2 > differences.length;
}

export function gstApart({ differences, small }: Comparison, gst: readonly string[]): readonly string[] | undefined {
  const lines = [...differences, ...small].filter(({ code }) => code !== null && gst.includes(code));
  const theirs = lines.filter((line) => line.theirs !== '0');
  return gst.length === 2 && lines.length === 2 && theirs.length === 1 ? gst : undefined;
}

export const unrealisedApart = ({ differences, small }: Comparison): boolean =>
  [...differences, ...small].some(({ code, name }) => code === null && name === unrealisedLine);

export function comparisonView(answer: Comparison, accounts: readonly { code: string; name: string }[]) {
  const { decimals } = answer;
  const figure = (minor: bigint | string) => formatFigure(String(minor), decimals);
  const chart = new Map(accounts.map(({ code, name }) => [code, name]));
  const differences = answer.differences.map((line) => row(line, decimals, answer.date, chart));
  const small = answer.small.map((line) => row(line, decimals, answer.date, chart));
  const names = new Map<string | null, string>(
    [...accounts, ...answer.small, ...answer.differences].map(({ code, name }) => [code, [code, name].filter(Boolean).join(' ')]),
  );
  const on = ({ code, amount, earlier }: CompareCause['on'][number]) => `${figure(size(amount))} on ${names.get(code) ?? code}${earlier ? " (as earlier years' profit)" : ''}`;
  const unexplainedOf = new Map(answer.differences.map((line, at) => [line.code, differences[at]!.left]));
  const agrees = !answer.causes.length && !differences.length && !answer.unmatched.length;
  const rounding = small.length ? ', apart from rounding of five cents or less' : '';
  const smallTotal = small.reduce((all, { left }) => all + left, 0n);
  return {
    agrees: agrees ? `The two agree${rounding}.` : '',
    waiting: answer.waiting ? `Bookings not in the ledger yet, and not counted: ${answer.waiting}` : '',
    causes: answer.causes.map((cause) => ({
      text: sentence((cause.perhaps ? perhapsMissing : words[cause.what])(dated(cause.found.map(({ of }) => of).filter(Boolean).join(' or ')))),
      links: opened(cause.found),
      on: [
        ...cause.on.map(on),
        ...(cause.likely ? [`likely ${on(cause.likely)}`] : []),
      ].join(', '),
    })),
    differences,
    small,
    smallSum: smallTotal ? figure(smallTotal) : '',
    unmatched: answer.unmatched.map(({ code, name, theirs }) => ({ account: [code, name].filter(Boolean).join(' '), theirs: figure(theirs) })),
    pairs: answer.pairs.map(([first, second]) => {
      const left = unexplainedOf.get(first) ?? 0n;
      return `Nothing here explains ${figure(left < 0n ? -left : left)} between ${names.get(first)} and ${names.get(second)}: look for one entry on those two.`;
    }),
  };
}
