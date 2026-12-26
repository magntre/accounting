import { exit, refuse, type Command, type Output } from './command.ts';
import { compareGstReturn, type ComparedReturn } from './compare/gst-return.ts';
import { judgeCompareMapping } from './compare/mapping.ts';
import type { What } from './compare/reasons.ts';
import { compareTrialBalance, otherWayRound, size, unexplained, type Compared, type Line } from './compare/trial-balance.ts';
import { isDate } from './dates.ts';
import { fileBytes } from './history/read.ts';
import { logged } from './ledger.ts';
import { formatAmount } from './money.ts';
import { rateSettings } from './fx/settings.ts';
import { refused } from './refusal.ts';

const reasons: Record<What, string> = {
  uncoded: 'bank lines not coded',
  unbooked: 'entries not in the ledger yet',
  later: 'entries booked after this date',
  draft: 'draft bill not approved',
  held: 'held invoices not booked',
};

export function showComparison({ date, currency, differences, small, unmatched, monthColumn, waiting }: Compared, { say }: Output) {
  const amount = (minor: bigint) => formatAmount(minor, currency);
  const line = ({ code, name, theirs, ours, foreign }: Line) =>
    say(`${code ?? '-'} ${name}: theirs ${amount(theirs)}, ours ${amount(ours)}, difference ${amount(ours - theirs)}${foreign ? ' (foreign: may be the rate)' : ''}`);
  const detailed = (given: Line) => {
    line(given);
    const seen = given.seen.filter((reason) => reason.amount !== 0n);
    for (const { what, amount: part, of } of seen) say(`  ${[reasons[what], of].filter(Boolean).join(', ')}: ${amount(part)}`);
    const rest = unexplained(given);
    say(rest ? `  ${seen.length ? 'seen, ' : ''}not explained: ${amount(rest)}` : '  explained');
    if (given.open.length) say(`  open here for exactly that: ${given.open.join(', ')}`);
  };
  say(`trial balance to ${date}, ${currency}, debits positive, difference is ours less theirs`);
  if (waiting) say(`bookings not in the ledger yet, and not counted: ${waiting}`);
  if (monthColumn) say('income and expense differ on nearly every account: the likely cause is a month column picked instead of year to date');
  for (const { code, name, theirs } of unmatched) say(`no account of the chart for ${[code, name].filter(Boolean).join(' ')}: theirs ${amount(theirs)}`);
  differences.forEach(detailed);
  if (small.length) {
    say(`small differences: ${small.length}, together ${amount(small.reduce((all, { theirs, ours }) => all + ours - theirs, 0n))}`);
    small.forEach(line);
  }
  for (const [first, second] of otherWayRound(differences)) {
    say(`nothing here explains ${amount(size(unexplained(first)))} between ${first.code} ${first.name} and ${second.code} ${second.name}: look for one entry on those two`);
  }
  if (!differences.length && !small.length && !unmatched.length) say('the two agree');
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
    return result.differences.length || result.small.length || result.unmatched.length ? exit.differs : exit.done;
  },
};

export function showReturnComparison(result: ComparedReturn, { say }: Output) {
  const { period, currency, differences, items, leftOut, unclaimed, unfiled, uncoded, waiting } = result;
  const amount = (minor: bigint) => formatAmount(minor, currency);
  const item = ({ date, code, gross, tax, number, bankLineId }: ComparedReturn['items'][number]) =>
    say(`  ${date} ${code} ${amount(gross)}, GST ${amount(tax)}, ${number ?? (bankLineId ? 'bank line' : 'journal')}`);
  say(`GST return ${period.start} to ${period.end}, ${currency}, difference is ours less theirs`);
  for (const { box, theirs, ours } of differences) {
    say(`box ${box}: theirs ${amount(theirs)}, ours ${amount(ours)}, difference ${amount(ours - theirs)}`);
  }
  if (!differences.length) say('the boxes you gave agree');
  if (waiting) say(`bookings not in the ledger yet, and not counted: ${waiting}`);
  if (uncoded) say(`bank lines to ${period.end} not coded yet, and not counted: ${uncoded}`);
  if (unfiled) say(`entries before ${period.start} in no recorded return, and not counted: ${unfiled}`);
  if (differences.length) {
    say(`in our boxes: ${items.length}`);
    items.forEach(item);
  }
  if (leftOut.length) say(`earlier items not in our boxes: ${leftOut.length}`);
  leftOut.forEach(item);
  if (unclaimed.length) say(`purchases with GST not claimed for want of supply information: ${unclaimed.length}`);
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
