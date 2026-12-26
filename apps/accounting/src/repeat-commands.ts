import { exit, type Command, type Output } from './command.ts';
import { isTenant as isUuid } from './database/database.ts';
import { draftRepeats, fieldsOf, listRepeats, readRepeat, setRepeat, stopRepeat, type Outcome, type RepeatFields } from './documents/repeats.ts';

const maxBytes = 100_000;
const badRepeat =
  'the input is not a repeating bill: JSON of at most 100,000 bytes with supplier, currency, at least one line, ' +
  'day (1 to 31), everyMonths (1 to 120), first (YYYY-MM-DD) and, if wanted, last, dueDays (0 to 365), reference and note';

function read(bytes: Uint8Array): RepeatFields | undefined {
  try {
    return readRepeat(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    return undefined;
  }
}

function describe(result: Outcome, { say, warn }: Output): number {
  if ('repeat' in result) {
    say(`stored ${result.repeat.id}, revision ${result.repeat.revision}; bills due makes the drafts`);
    return exit.done;
  }
  if (result.refused === 'past') {
    warn(`nothing is stored: the first date is past, and ${result.drafts} drafts are already due; to make them, run this again with --past`);
  } else if (result.refused === 'too_far') {
    warn(`the first date is too far back: ${result.drafts} drafts would be due`);
  } else if (result.refused === 'no_books') {
    warn('there are no books for this tenant');
  } else if (result.refused === 'stopped') {
    warn('this repeating bill is stopped');
  } else {
    warn('this repeating bill is not as this command expects; bills repeats shows its revision');
  }
  return exit.refusedInput;
}

const repeat: Command = {
  required: ['tenant', 'id'],
  optional: ['revision'],
  flags: ['past'],
  writes: true,
  act: async ({ database }, { tenant, id, revision, past, by }, output, host) => {
    if (!isUuid(id!) || (revision !== undefined && !/^[1-9][0-9]{0,8}$/.test(revision))) {
      output.warn('--id must be a UUID, and --revision a number that bills repeats shows');
      return exit.refusedInput;
    }
    const fields = read(await host.input(maxBytes));
    if (!fields) {
      output.warn(badRepeat);
      return exit.refusedInput;
    }
    const asked = { id: id!, revision: revision === undefined ? undefined : Number(revision), past: past !== undefined };
    return describe(await setRepeat(database, tenant!, asked, fields, { by: { operator: by ?? 'operator' }, now: new Date() }), output);
  },
};

const repeats: Command = {
  required: ['tenant'],
  act: async ({ database }, { tenant }, { say }) => {
    const found = await listRepeats(database, tenant!);
    for (const repeat of found) {
      const { id, revision, supplier, day, everyMonths, first, last, stopped } = repeat;
      const until = last === null ? '' : ` until ${last}`;
      const state = stopped ? ', stopped' : '';
      say(`${id} revision ${revision}: ${supplier}, day ${day} every ${everyMonths} months from ${first}${until}${state}`);
      say(JSON.stringify(fieldsOf(repeat)));
    }
    if (!found.length) say('there are no repeating bills');
    return exit.done;
  },
};

const due: Command = {
  required: ['tenant'],
  writes: true,
  act: async ({ database }, { tenant, by }, { say }) => {
    const drafts = await draftRepeats(database, tenant!, { by: { operator: by ?? 'operator' }, now: new Date() });
    say(`${drafts} drafts made; nothing is approved or booked`);
    return exit.done;
  },
};

const stop: Command = {
  required: ['tenant', 'repeat'],
  writes: true,
  act: async ({ database }, { tenant, repeat: id, by }, { say, warn }) => {
    if (!(await stopRepeat(database, tenant!, id!, { by: { operator: by ?? 'operator' }, now: new Date() }))) {
      warn('there is no repeating bill with this id');
      return exit.refusedInput;
    }
    say('stopped; the drafts it made are kept');
    return exit.done;
  },
};

export const repeatCommands: Record<string, Command> = {
  'bills repeat': repeat,
  'bills repeats': repeats,
  'bills due': due,
  'bills stop': stop,
};
