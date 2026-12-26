import { exit, refuse, type Command, type Output } from './command.ts';
import { judgeCompareMapping } from './compare/mapping.ts';
import type { What } from './compare/reasons.ts';
import { compareTrialBalance, type Compared, type Line } from './compare/trial-balance.ts';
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
  draft: 'draft bills not approved',
  held: 'held invoices not booked',
};

export function showComparison({ date, currency, differences, small, unmatched, monthColumn, waiting }: Compared, { say }: Output) {
  const amount = (minor: bigint) => formatAmount(minor, currency);
  const line = ({ code, name, theirs, ours, foreign }: Line) =>
    say(`${code ?? '-'} ${name}: theirs ${amount(theirs)}, ours ${amount(ours)}, difference ${amount(ours - theirs)}${foreign ? ' (foreign: may be the rate)' : ''}`);
  const explained = (given: Line) => {
    line(given);
    const seen = given.seen.filter((reason) => reason.amount !== 0n);
    for (const { what, amount: part } of seen) say(`  ${reasons[what]}: ${amount(part)}`);
    const rest = seen.reduce((left, reason) => left - reason.amount, given.ours - given.theirs);
    say(rest ? `  ${seen.length ? 'seen, ' : ''}not explained: ${amount(rest)}` : '  explained');
  };
  say(`trial balance to ${date}, ${currency}, debits positive, difference is ours less theirs`);
  if (waiting) say(`bookings not in the ledger yet, and not counted: ${waiting}`);
  if (monthColumn) say('income and expense differ on nearly every account: the likely cause is a month column picked instead of year to date');
  differences.forEach(explained);
  for (const { code, name, theirs } of unmatched) say(`no account of the chart for ${[code, name].filter(Boolean).join(' ')}: theirs ${amount(theirs)}`);
  if (small.length) {
    say(`small differences: ${small.length}, together ${amount(small.reduce((all, { theirs, ours }) => all + ours - theirs, 0n))}`);
    small.forEach(line);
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

export const compareCommands = { 'compare trial-balance': trialBalance };
