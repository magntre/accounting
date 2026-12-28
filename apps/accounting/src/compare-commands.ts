import { exit, refuse, type Command, type Output } from './command.ts';
import { size, type Cause } from './compare/causes.ts';
import { compareGstReturn, smallDifference, type ComparedReturn } from './compare/gst-return.ts';
import { judgeCompareMapping } from './compare/mapping.ts';
import type { What } from './compare/reasons.ts';
import { compareTrialBalance, otherWayRound, unexplained, type Compared, type Line } from './compare/trial-balance.ts';
import { isDate } from './dates.ts';
import { fileBytes } from './history/read.ts';
import { logged } from './ledger.ts';
import { formatAmount } from './money.ts';
import { rateSettings } from './fx/settings.ts';
import { refused } from './refusal.ts';

const reasons: Record<What, (of: string) => string> = {
  uncoded: () => 'bank lines not coded',
  held: () => 'held invoices not booked',
  draft: (of) => `draft bill ${of} is not approved here`,
  unbooked: (of) => `${of} is not in the ledger yet`,
  later: (of) => `${of} was booked after this date`,
  missing: (of) => `${of} is not in the other system`,
};

export function showComparison({ date, currency, causes, differences, small, unmatched, monthColumn, waiting }: Compared, { say }: Output) {
  const amount = (minor: bigint) => formatAmount(minor, currency);
  const line = ({ code, name, theirs, ours, foreign }: Line) =>
    say(`${code ?? '-'} ${name}: theirs ${amount(theirs)}, ours ${amount(ours)}, difference ${amount(ours - theirs)}${foreign ? ' (foreign: may be the rate)' : ''}`);
  const cause = ({ what, found, parts, likely, perhaps }: Cause) => {
    const on = parts.map((part) => `${amount(size(part.amount))} on ${part.line}${part.earlier ? " (as earlier years' profit)" : ''}`);
    if (likely) on.push(`likely ${amount(size(likely.amount))} on ${likely.line}`);
    const of = found.map((one) => one.of).join(' or ');
    say(`  ${perhaps ? `${of} may not be in the other system` : reasons[what](of)}: ${on.join(', ')}`);
  };
  const detailed = (given: Line) => {
    line(given);
    if (given.explained) say(`  taken by the causes above: ${amount(given.explained)}`);
    say(`  not explained: ${amount(unexplained(given))}`);
    if (given.open.length) say(`  open here for exactly that: ${given.open.map(({ of, paidOn }) => (paidOn ? `${of} (a payment on ${paidOn}, after this day)` : of)).join(', ')}`);
  };
  say(`trial balance to ${date}, ${currency}, debits positive, difference is ours less theirs`);
  if (waiting) say(`bookings not in the ledger yet, and not counted: ${waiting}`);
  for (const { code, name, theirs } of unmatched) say(`no account of the chart for ${[code, name].filter(Boolean).join(' ')}: theirs ${amount(theirs)}`);
  if (causes.length) say(`causes found: ${causes.length}`);
  causes.forEach(cause);
  if (causes.length && differences.length) say('left over:');
  differences.forEach(detailed);
  if (small.length) {
    say(`small differences: ${small.length}, together ${amount(small.reduce((all, given) => all + unexplained(given), 0n))}`);
    for (const given of small) {
      line(given);
      if (given.explained) say(`  left after the causes above: ${amount(unexplained(given))}`);
    }
  }
  for (const [first, second] of otherWayRound(differences)) {
    say(`nothing here explains ${amount(size(unexplained(first)))} between ${first.code} ${first.name} and ${second.code} ${second.name}: look for one entry on those two`);
  }
  if (monthColumn) say('income and expense are still smaller in the file on nearly every account: it may hold one month instead of the year to date, so check that');
  if (!causes.length && !differences.length && !small.length && !unmatched.length) say('the two agree');
}

const trialBalance: Command = {
  required: ['tenant', 'date', 'mapping'],
  ledger: () => true,
  act: async ({ database, ledger }, values, output, host, env) => {
    const { tenant, date } = values;
    if (!isDate(date!)) return refuse(refused({ code: 'bad_date', message: 'a date is written YYYY-MM-DD' }), output);
    const mapping = judgeCompareMapping(values.mapping!);
    if ('refused' in mapping) return refuse(mapping, output);
    const reads = logged(ledger!, 'command=compare-trial-balance', output.warn);
    const result = await compareTrialBalance(database, reads, tenant!, await host.input(fileBytes), {
      date: date!,
      mapping,
      maxAgeDays: rateSettings(env).maxAgeDays,
    });
    if ('refused' in result) return refuse(result, output);
    showComparison(result, output);
    return result.causes.length || result.differences.length || result.small.length || result.unmatched.length ? exit.differs : exit.done;
  },
};

export function showReturnComparison(result: ComparedReturn, { say }: Output) {
  const { period, currency, differences, items, leftOut, unclaimed, unfiled, uncoded, waiting } = result;
  const amount = (minor: bigint) => formatAmount(minor, currency);
  const item = ({ date, code, gross, tax, number, bankLineId }: ComparedReturn['items'][number]) =>
    say(`  ${date} ${code} ${amount(gross)}, GST ${amount(tax)}, ${number ?? (bankLineId ? 'bank line' : 'journal')}`);
  say(`GST return ${period.start} to ${period.end}, ${currency}, difference is ours less theirs`);
  const small = differences.filter(smallDifference);
  const large = differences.filter((difference) => !small.includes(difference));
  const box = ({ box, theirs, ours }: (typeof differences)[number]) =>
    say(`box ${box}: theirs ${amount(theirs)}, ours ${amount(ours)}, difference ${amount(ours - theirs)}`);
  large.forEach(box);
  if (small.length) say(`small differences: ${small.length}`);
  small.forEach(box);
  if (!differences.length) say('the boxes you gave agree');
  if (waiting) say(`bookings not in the ledger yet, and not counted: ${waiting}`);
  if (uncoded) say(`bank lines to ${period.end} not coded yet, and not counted: ${uncoded}`);
  if (unfiled) say(`entries before ${period.start} in no recorded return, and not counted: ${unfiled}`);
  if (large.length) {
    say(`in our boxes: ${items.length}`);
    items.forEach(item);
  }
  if (leftOut.length) say(`earlier items not in our boxes: ${leftOut.length}`);
  leftOut.forEach(item);
  if (unclaimed.length) say(`purchases without a tax invoice, GST not claimed: ${unclaimed.length}`);
  unclaimed.forEach(item);
  return differences.length ? exit.differs : exit.done;
}

const gstReturn: Command = {
  required: ['tenant', 'period-end', 'boxes'],
  act: async ({ database }, values, output) => {
    const periodEnd = values['period-end']!;
    if (!isDate(periodEnd)) return refuse(refused({ code: 'bad_date', message: 'a date is written YYYY-MM-DD' }), output);
    const result = await compareGstReturn(database, values.tenant!, periodEnd, values.boxes!, new Date());
    if ('refused' in result) return refuse(result, output);
    return showReturnComparison(result, output);
  },
};

export const compareCommands = { 'compare trial-balance': trialBalance, 'compare gst-return': gstReturn };
