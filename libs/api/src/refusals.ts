export const unnamedRefusal = 'the ledger did not take it';

export const refusalReasons = {
  PERIOD_LOCKED: 'the period is closed',
  ALREADY_REVERSED: 'it was already undone',
  NO_LINES: 'it has no lines',
  TOO_MANY_LINES: 'it has too many lines',
  ZERO_AMOUNT_LINE: 'a line has no amount',
  UNDEFINED_SIDE: 'a line is neither a debit nor a credit',
  UNBALANCED: 'its debits and credits are not equal',
  AMOUNT_OVERFLOW: 'an amount is too large',
  TOO_MANY_ROWS: 'it changes too much at once',
  OVERDRAWN: 'an account that may not go below zero would have gone below it',
  NO_SUCH_LEDGER: 'the ledger does not have these books',
  NO_SUCH_ACCOUNT: 'the ledger does not have one of its accounts',
  NO_SUCH_ENTRY: 'the ledger does not have the entry it undoes',
  LINES_DO_NOT_MIRROR: 'it does not match the entry it undoes',
  DATE_BEFORE_REVERSED_ENTRY: 'it is dated before the entry it undoes',
  LOCK_DATE_TOO_LATE: 'the closing date is too late',
  INVALID_ARGUMENT: unnamedRefusal,
  FAILED_PRECONDITION: unnamedRefusal,
};

export const askServer = 'Ask the person who runs the server.';

export const closedFor = (refusal: string | null | undefined) => !!refusal?.startsWith('PERIOD_LOCKED');

const codeOf = (refusal: string | null | undefined) => refusal?.split(' ')[0] ?? '';

const named = (code: string) => (Object.hasOwn(refusalReasons, code) ? refusalReasons[code as keyof typeof refusalReasons] : unnamedRefusal);

export function codeToTell(refusal: string | null | undefined): string {
  const code = codeOf(refusal);
  return code && named(code) === unnamedRefusal ? `Tell the person who runs the server this code: ${code}.` : '';
}

export function refusalReason(refusal: string | null | undefined, day: (date: string) => string): string {
  const words = named(codeOf(refusal));
  const through = /\bthrough (\d{4}-\d{2}-\d{2})\b/.exec(refusal ?? '')?.[1];
  return through ? `${words}, up to ${day(through)}` : words;
}
