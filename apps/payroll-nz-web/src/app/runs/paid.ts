import type { elsewherePage } from '../../../../payroll-nz/src/views/pay-runs.ts';
import type { Wire } from '../days.ts';

export type ToRecord = Wire<ReturnType<typeof elsewherePage>>;

type Line = NonNullable<NonNullable<ToRecord['current']>['record']>['lines'][number];

export const payKinds: readonly (readonly [Line['kind'], string])[] = [
  ['time-worked', 'Pay for time worked'],
  ['paid-leave', 'Pay for leave or a holiday'],
  ['other-pay', 'Other pay, such as a bonus or commission'],
  ['cash-up', 'Annual holidays paid out'],
  ['acc-weekly-compensation', 'ACC weekly compensation'],
  ['reimbursement', 'Reimbursement'],
  ['employer-superannuation', 'Employer superannuation or KiwiSaver'],
];

export const leaveNames = [
  ['annual', 'Annual holidays'],
  ['alternative', 'Alternative holiday'],
  ['sick', 'Sick leave'],
  ['bereavement', 'Bereavement leave'],
  ['family-violence', 'Family violence leave'],
] as const;

export const holidayAnswers = [
  ['off', 'Did not work it'],
  ['worked', 'Worked it, no alternative holiday owed'],
  ['owed', 'Worked it, an alternative holiday is owed'],
] as const;

export type Holiday = { date: string; worked: boolean; alternativeOwed: boolean };

export type TakingBack = { id: string; employment: string; replaces: string; takeBack: true };

export type Recording = {
  id: string;
  employment: string;
  replaces: string | null;
  paidOn: string;
  lines: { kind: string; amount: string; contractual: boolean; regular: boolean }[];
  days: { date: string; day: 'worked' | 'paid-leave'; hoursHundredths: number }[];
  leave: { date: string; kind: string }[];
  publicHolidays: Holiday[];
  anniversaryDay: Holiday | null;
};

export type Fields = Readonly<Record<string, string>>;

export function datesOf(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let at = Date.parse(from); at <= Date.parse(to); at += 86_400_000) dates.push(new Date(at).toISOString().slice(0, 10));
  return dates;
}

const answerOf = ({ worked, alternativeOwed }: { worked: boolean; alternativeOwed: boolean }) =>
  alternativeOwed ? 'owed' : worked ? 'worked' : 'off';

const holiday = (date: string, answer: string): Holiday => ({ date, worked: answer !== 'off', alternativeOwed: answer === 'owed' });

export const takingBack = (run: string, view: ToRecord): TakingBack | undefined =>
  view.current?.record ? { id: run, employment: view.employmentId, replaces: view.current.id, takeBack: true } : undefined;

const dollars = (minor: string) => `${minor.padStart(3, '0').slice(0, -2)}.${minor.padStart(3, '0').slice(-2)}`;

const hoursTyped = (hundredths: number | string) => String(Number(hundredths) / 100);

function knownFrom(onRecord: ToRecord['onRecord']): Fields {
  return Object.fromEntries(
    onRecord.flatMap(({ date, kind, leave, hoursHundredths }) => {
      if (kind === 'hours') return [[`worked ${date}`, hoursTyped(hoursHundredths)]];
      const taken = [[`paid-leave ${date}`, hoursTyped(hoursHundredths)]];
      return leave === 'public-holiday' ? taken : [...taken, [`leave ${date}`, leave ?? '']];
    }),
  );
}

const yesNo = (answer: boolean) => (answer ? 'yes' : 'no');

export function startOf(view: Pick<ToRecord, 'onRecord' | 'current'>): { readonly key: string; readonly fields: Fields } {
  const fields = filledFrom(view);
  return { key: JSON.stringify([view.current?.id ?? '', fields]), fields };
}

export function filledFrom(view: Pick<ToRecord, 'onRecord' | 'current'>): Fields {
  if (!view.current?.record) return knownFrom(view.onRecord);
  const { paidOn, lines, days, leave, publicHolidays, anniversaryDay } = view.current.record;
  return Object.fromEntries([
    ['paidOn', paidOn],
    ...lines.flatMap(({ kind, amount, contractual, regular }, at) => [
      [`kind${at}`, kind],
      [`amount${at}`, dollars(amount.minor)],
      ...(kind === 'other-pay' ? [[`agreed${at}`, yesNo(contractual)], [`usual${at}`, yesNo(regular)]] : []),
      ...(kind === 'time-worked' && !regular ? [[`unusual${at}`, 'on']] : []),
    ]),
    ...days.map(({ date, day, hoursHundredths }) => [`${day} ${date}`, hoursTyped(hoursHundredths)]),
    ...leave.map(({ date, kind }) => [`leave ${date}`, kind]),
    ...publicHolidays.map((one) => [`holiday ${one.date}`, answerOf(one)]),
    ...(anniversaryDay === undefined ? [] : [['anniversaryFell', yesNo(anniversaryDay !== null)]]),
    ...(anniversaryDay ? [['anniversaryDate', anniversaryDay.date], ['anniversaryAnswer', answerOf(anniversaryDay)]] : []),
  ]);
}

function amountTyped(value: string): string {
  const bare = value.replace(/^\$/, '');
  return /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(bare) ? bare.replaceAll(',', '') : bare;
}

function centsTyped(value: string): bigint | undefined {
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return undefined;
  const [whole, cents = ''] = value.split('.');
  return BigInt(`${whole}${cents.padEnd(2, '0')}`);
}

export function offWithoutLeave(view: Pick<ToRecord, 'from' | 'to' | 'holidays'>, fields: Fields) {
  const without = (date: string, answer: string | undefined) => answer === 'off' && !fields[`paid-leave ${date}`]?.trim();
  const fell = fields['anniversaryFell'] === 'yes' ? (fields['anniversaryDate'] ?? '') : '';
  const inPeriod = fell >= view.from && fell <= view.to && !view.holidays.includes(fell);
  return {
    holidays: view.holidays.filter((date) => without(date, fields[`holiday ${date}`])),
    anniversary: inPeriod && without(fell, fields['anniversaryAnswer']) ? fell : undefined,
  };
}

const apartKinds = ['reimbursement', 'employer-superannuation'];

export function summaryOf(view: Pick<ToRecord, 'from' | 'to'>, fields: Fields, rows: number) {
  let paid = 0n;
  let apart = 0n;
  let unread = false;
  for (let at = 0; at < rows; at += 1) {
    const typed = (fields[`amount${at}`] ?? '').trim();
    const read = centsTyped(amountTyped(typed));
    const kind = fields[`kind${at}`] ?? '';
    unread ||= typed !== '' && (read === undefined || !kind);
    const cents = kind ? (read ?? 0n) : 0n;
    if (apartKinds.includes(kind)) apart += cents;
    else paid += cents;
  }
  const days = datesOf(view.from, view.to).filter((date) => fields[`worked ${date}`]?.trim() || fields[`paid-leave ${date}`]?.trim()).length;
  return { paid: { minor: String(paid) }, apart: { minor: String(apart) }, days, unread };
}

function flagsOf(kind: string, value: (name: string) => string, at: number) {
  if (kind === 'time-worked') return { contractual: true, regular: value(`unusual${at}`) !== 'on' };
  if (kind === 'paid-leave') return { contractual: true, regular: true };
  if (kind !== 'other-pay') return { contractual: false, regular: false };
  const [agreed, usual] = [value(`agreed${at}`), value(`usual${at}`)];
  return agreed && usual ? { contractual: agreed === 'yes', regular: usual === 'yes' } : undefined;
}

export function recordingOf(run: string, view: ToRecord, fields: Fields, rows: number, day: (date: string) => string): Recording | string {
  const value = (name: string) => (fields[name] ?? '').trim();
  if (!value('paidOn')) return 'Choose the day it was paid.';
  const lines: Recording['lines'] = [];
  for (let at = 0; at < rows; at += 1) {
    const amount = amountTyped(value(`amount${at}`));
    const kind = value(`kind${at}`);
    if (!amount && !kind) continue;
    if (!kind) return 'Choose what each amount is for.';
    const cents = centsTyped(amount);
    if (cents === undefined) return 'Type each amount in dollars, such as 1234.50.';
    const flags = flagsOf(kind, value, at);
    if (!flags) return 'Answer both questions about the other pay.';
    lines.push({ kind, amount: dollars(String(cents)), ...flags });
  }
  const paidFor = lines.filter(({ kind, amount }) => !apartKinds.includes(kind) && (centsTyped(amount) ?? 0n) > 0n);
  if (!paidFor.length) return 'Enter what they were paid for work or leave.';
  const days: Recording['days'] = [];
  const leave: Recording['leave'] = [];
  for (const date of datesOf(view.from, view.to)) {
    let ofDay = 0;
    for (const sort of ['worked', 'paid-leave'] as const) {
      const hours = value(`${sort} ${date}`);
      if (!hours) continue;
      const hoursHundredths = /^\d{1,2}(\.\d{1,2})?$/.test(hours) ? Math.round(Number(hours) * 100) : 0;
      if (hoursHundredths < 1 || hoursHundredths > 2400) return `${day(date)}: type hours as a number up to 24, such as 7.5.`;
      ofDay += hoursHundredths;
      if (ofDay > 2400) return `${day(date)}: hours worked and on paid leave come to more than 24.`;
      days.push({ date, day: sort, hoursHundredths });
    }
    const kind = value(`leave ${date}`);
    if (kind) leave.push({ date, kind });
  }
  if (!days.length && paidFor.some(({ kind }) => kind === 'time-worked' || kind === 'paid-leave')) return 'Enter the hours worked or on paid leave that the pay was for.';
  const given = new Set([...days, ...leave].map(({ date }) => date));
  const missed = view.onRecord.find(({ date }) => !given.has(date));
  if (missed) return `${day(missed.date)} has ${missed.kind} on record here. Enter that day too, as it was paid.`;
  const publicHolidays: Holiday[] = [];
  for (const date of view.holidays) {
    const answer = value(`holiday ${date}`);
    if (!answer) return `Say what happened on the public holiday, ${day(date)}.`;
    publicHolidays.push(holiday(date, answer));
  }
  const fell = value('anniversaryFell');
  if (!fell) return 'Say whether your regional anniversary day was in this period.';
  const date = value('anniversaryDate');
  const answer = value('anniversaryAnswer');
  if (fell === 'yes') {
    if (!date) return 'Choose the date of the anniversary day.';
    if (date < view.from || date > view.to) return `The anniversary day has to be from ${day(view.from)} to ${day(view.to)}.`;
    if (view.holidays.includes(date)) return `${day(date)} is already asked about above. Choose the day the anniversary was kept.`;
    if (!answer) return `Say what happened on the regional anniversary day, ${day(date)}.`;
  }
  const anniversaryDay = fell === 'yes' ? holiday(date, answer) : null;
  const atWork = new Set(days.filter((one) => one.day === 'worked').map(({ date }) => date));
  for (const one of anniversaryDay ? [...publicHolidays, anniversaryDay] : publicHolidays) {
    if (one.worked && !atWork.has(one.date)) return `${day(one.date)}: they worked that public holiday, so enter the hours worked.`;
    if (!one.worked && atWork.has(one.date)) return `${day(one.date)} has hours worked, so the public holiday cannot be answered as not worked.`;
  }
  return { id: run, employment: view.employmentId, replaces: view.current?.id ?? null, paidOn: value('paidOn'), lines, days, leave, publicHolidays, anniversaryDay };
}
