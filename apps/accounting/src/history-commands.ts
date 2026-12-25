import { exit, refuse, type Command, type Output } from './command.ts';
import { importHistory, listHistory, withdrawHistory, type Report } from './history/import.ts';
import { judgeHistoryMapping } from './history/mapping.ts';
import { fileBytes } from './history/read.ts';
import { formatAmount } from './money.ts';
import { refused } from './refusal.ts';

const listed = 100;

function show(report: Report, { say }: Output) {
  const { business, currency, startsOn, endsOn, read, kept, skipped, unused, unmapped, debit, credit, id } = report;
  say(`${business ?? 'a business with no name'}: year ${startsOn} to ${endsOn}`);
  say(`rows: ${read} read, ${kept} kept, ${skipped.length} skipped`);
  for (const { row, reason } of skipped.slice(0, listed)) say(`skipped row ${row}: ${reason}`);
  if (skipped.length > listed) say(`and ${skipped.length - listed} more skipped`);
  if (unused.length) say(`columns not read: ${unused.join(', ')}`);
  const difference = debit - credit;
  say(`debit ${formatAmount(debit, currency)}, credit ${formatAmount(credit, currency)}, difference ${formatAmount(difference, currency)}`);
  for (const account of unmapped) say(`no account of the chart for ${account}`);
  say(id ? `imported as ${id}` : 'nothing is stored: add --commit to store it');
}

const importFile: Command = {
  required: ['tenant', 'kind', 'year-end', 'mapping'],
  flags: ['commit'],
  writes: true,
  act: async ({ database }, values, output, host) => {
    const { tenant, kind, mapping: written, commit, by } = values;
    if (kind !== 'tb' && kind !== 'gl') return refuse(refused({ code: 'bad_kind', message: 'the kind is tb or gl' }), output);
    const mapping = judgeHistoryMapping(written!, kind);
    if ('refused' in mapping) return refuse(mapping, output);
    const result = await importHistory(database, tenant!, await host.input(fileBytes), {
      kind,
      yearEnd: values['year-end']!,
      mapping,
      written: written!,
      by: by ?? 'operator',
      now: new Date(),
      commit: commit !== undefined,
    });
    if ('refused' in result) return refuse(result, output);
    show(result, output);
    return result.unmapped.length || result.debit !== result.credit ? exit.refusedInput : exit.done;
  },
};

const list: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say }) => {
    const imports = await listHistory(database, tenant!);
    for (const { id, kind, startsOn, endsOn, rows, by, withdrawn } of imports) {
      say([id, kind, `${startsOn} to ${endsOn}`, `${rows} rows`, `by ${by}`, ...(withdrawn ? ['withdrawn'] : [])].join(' '));
    }
    if (!imports.length) say('there are no imports of earlier years');
    return exit.done;
  },
};

const withdraw: Command = {
  required: ['tenant', 'import', 'reason'],
  writes: true,
  act: async ({ database }, values, output) => {
    const problem = await withdrawHistory(database, values.tenant!, values.import!, {
      reason: values.reason!,
      by: values.by ?? 'operator',
      now: new Date(),
    });
    if (problem) return refuse(problem, output);
    output.say('the import is withdrawn');
    return exit.done;
  },
};

export const historyCommands = { 'history import': importFile, 'history list': list, 'history withdraw': withdraw };
