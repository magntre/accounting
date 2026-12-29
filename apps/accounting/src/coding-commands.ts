import { readAnnotation } from './bank/annotation.ts';
import { liveMatch, planCoding, saveCoding, type Planned } from './bank/coding.ts';
import { planConversion, saveConversion, type Conversion } from './bank/conversion.ts';
import { partsBytes, readParts } from './bank/parts.ts';
import { lateFor, lateLedger, lateLines, previewUndo } from './books/late.ts';
import { planReversal, saveReversal } from './books/reversal.ts';
import { exit, refuse, type Command, type Output, type Services } from './command.ts';
import { isTenant as isUuid } from './database/database.ts';
import { rateSettings } from './fx/settings.ts';
import { formatAmount } from './money.ts';
import { deliverPending } from './outbox/deliver.ts';
import { delivery, report, send } from './posting-commands.ts';
import { refused } from './refusal.ts';
import { record } from './users/events.ts';

function describe({ date, amount, currency, lines, rows, paid, warnings, hints, codes }: Planned, { say }: Output): void {
  const money = (minor: bigint) => formatAmount(minor, currency);
  say(`line of ${date}, ${money(amount)} ${currency}, booked as:`);
  for (const line of lines) {
    const other = line.currency && line.currency !== currency ? line.currency : undefined;
    const booked = formatAmount(line.amount, line.currency ?? currency);
    say(`${line.side} ${codes.get(line.account)} ${booked}${other ? ` ${other}` : ''}`);
  }
  for (const { position, code, net, tax, gross } of rows) {
    say(`part ${position}: ${code}, net ${money(net)}, tax ${money(tax)}, gross ${money(gross)}`);
  }
  for (const { position, kind, number, amount, currency: held, tax, taxCurrency } of paid) {
    const settled = held === currency ? money(amount) : `${formatAmount(amount, held)} ${held}`;
    const due = taxCurrency === currency ? money(tax) : `${formatAmount(tax, taxCurrency)} ${taxCurrency}`;
    say(`part ${position}: pays ${settled} of ${kind} ${number}, tax falling due ${due}`);
  }
  for (const warning of warnings) say(`warning: ${warning}`);
  for (const hint of hints) say(`hint: ${hint}`);
}

async function saidLate(
  services: Services,
  tenant: string,
  { date, booked, result }: Pick<Planned, 'date' | 'booked' | 'result'>,
  { say }: Output,
): Promise<string> {
  if (booked === date) return '';
  for (const line of await lateLines(services, tenant, { date: booked, trueDate: date }, result)) say(line);
  return ` and --book-on=${booked}`;
}

const code: Command = {
  required: ['tenant', 'line'],
  optional: ['book-on', 'contact'],
  flags: ['book'],
  writes: true,
  ledger: lateLedger,
  act: async (services, { tenant, line, book, by, contact, 'book-on': bookOn }, output, host, env) => {
    const about = readAnnotation({ contact: contact === undefined ? undefined : { name: contact } });
    if ('refused' in about) return refuse(about, output);
    const { maxAgeDays } = rateSettings(env);
    const parts = readParts(await host.input(partsBytes));
    if ('refused' in parts) return refuse(parts, output);
    const late = await lateFor(services, tenant!, bookOn, output.warn);
    const planned = await planCoding(services.database, tenant!, line!, parts, maxAgeDays, about, late);
    if ('refused' in planned) return refuse(planned, output);
    describe(planned, output);
    const flag = await saidLate(services, tenant!, planned, output);
    if (!book) {
      output.say(`nothing is written; to book it, run this again with --book${flag}`);
      return exit.done;
    }
    const saved = await saveCoding(services.database, tenant!, line!, parts, {
      by: { operator: by ?? 'operator' },
      now: new Date(),
      maxAgeDays,
      late,
    }, about);
    if ('refused' in saved) return refuse(saved, output);
    return send(delivery(services, tenant!, 'bank-code', output), saved.id, output);
  },
};

function describeConversion({ date, lines, codes }: Conversion, { say }: Output): void {
  say(`conversion of ${date}, booked as:`);
  for (const { account, side, amount, currency } of lines) {
    say(`${side} ${codes.get(account)} ${formatAmount(amount, currency)} ${currency}`);
  }
}

const convert: Command = {
  required: ['tenant', 'line', 'with'],
  optional: ['book-on'],
  flags: ['apart', 'book'],
  writes: true,
  ledger: lateLedger,
  act: async (services, { tenant, line, with: other, apart, book, by, 'book-on': bookOn }, output, host, env) => {
    const late = await lateFor(services, tenant!, bookOn, output.warn);
    const terms = { maxAgeDays: rateSettings(env).maxAgeDays, apart: apart !== undefined, late };
    const pair = { out: line!, in: other! };
    const planned = await planConversion(services.database, tenant!, pair, terms);
    if ('refused' in planned) return refuse(planned, output);
    describeConversion(planned, output);
    const flag = await saidLate(services, tenant!, planned, output);
    if (!book) {
      output.say(`nothing is written; to book it, run this again with --book${flag}`);
      return exit.done;
    }
    const who = { by: { operator: by ?? 'operator' }, now: new Date() };
    const saved = await saveConversion(services.database, tenant!, pair, { ...who, ...terms });
    if ('refused' in saved) return refuse(saved, output);
    return send(delivery(services, tenant!, 'bank-convert', output), saved.id, output);
  },
};

const undo: Command = {
  required: ['tenant', 'line'],
  optional: ['book-on'],
  flags: ['book'],
  writes: true,
  ledger: lateLedger,
  act: async (services, { tenant, line, book, by, 'book-on': bookOn }, output) => {
    const { database } = services;
    const nothing = refused({ code: 'not_coded', message: 'there is no coded line with this id' });
    if (!isUuid(line!)) return refuse(nothing, output);
    const found = () => database.withTenant(tenant!, (client) => liveMatch(client, tenant!, line!));
    let match = await found();
    if (!match) return refuse(nothing, output);
    if (book && match.state === 'pending') {
      const delivered = report(await deliverPending(delivery(services, tenant!, 'bank-undo', output)), output);
      match = await found();
      if (!match) {
        output.say('the ledger refused the posting, so there is nothing to undo');
        return delivered;
      }
      if (match.state === 'pending') return exit.failed;
    }
    const late = await lateFor(services, tenant!, bookOn, output.warn);
    if (!book) {
      output.say(`undo of ${match.key} (${match.state}): a reversal with debit and credit swapped`);
      const original = match.state === 'booked' ? await planReversal(database, tenant!, match.key) : undefined;
      if (original && 'refused' in original) return refuse(original, output);
      return previewUndo(services, tenant!, original, late, output);
    }
    const original = await planReversal(database, tenant!, match.key);
    if ('refused' in original) return refuse(original, output);
    const event = { tenant: tenant!, at: new Date(), by: { operator: by ?? 'operator' }, action: 'undone' as const, subject: line };
    const id = await saveReversal(database, tenant!, original, (client) => record(client, event), late);
    if (typeof id !== 'string') return refuse(id, output);
    return send(delivery(services, tenant!, 'bank-undo', output), id, output);
  },
};

export const codingCommands: Record<string, Command> = { 'bank code': code, 'bank convert': convert, 'bank undo': undo };
