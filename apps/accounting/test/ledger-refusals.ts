import type { ledgerClient } from '../../../libs/ledger/src/index.ts';

type Calls = ReturnType<typeof ledgerClient>;

const invalidArgument = 3;

const refusal = (message: string) =>
  Object.assign(new Error(`${invalidArgument} INVALID_ARGUMENT: ${message}`), { code: invalidArgument });

const isDate = (text: string) => {
  const time = Date.parse(`${text}T00:00:00Z`);
  const real = !Number.isNaN(time) && new Date(time).toISOString().startsWith(`${text}T`);
  return real && text !== '0001-01-01';
};

export function asTheLedger<Ledger>(standIn: Ledger): Ledger {
  const given = standIn as unknown as Partial<Calls>;
  const checked: Partial<Calls> = { ...given };
  const { appendEntry, getBalance, getTrialBalance, listAccountLines } = given;
  if (appendEntry) {
    checked.appendEntry = async (...asked) => {
      if (!isDate(asked[2].posting_date)) throw refusal('posting_date is not a date.');
      return appendEntry(...asked);
    };
  }
  if (getBalance) {
    checked.getBalance = async (...asked) => {
      if (!isDate(asked[3])) throw refusal('as_of is not a date.');
      return getBalance(...asked);
    };
  }
  if (getTrialBalance) {
    checked.getTrialBalance = async (...asked) => {
      if (!isDate(asked[2])) throw refusal('as_of is not a date.');
      return getTrialBalance(...asked);
    };
  }
  if (listAccountLines) {
    checked.listAccountLines = async (...asked) => {
      const { from_date, to_date } = asked[3];
      if (!isDate(from_date)) throw refusal('from_date is not a date.');
      if (!isDate(to_date) || to_date < from_date) throw refusal('to_date is not a date on or after from_date.');
      return listAccountLines(...asked);
    };
  }
  return checked as Ledger;
}
