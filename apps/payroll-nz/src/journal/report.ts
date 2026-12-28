import type { Sent, SentAgain } from './send.ts';

export function reportLine({ run, id, payDate, answer: { state, reason, bookedDate, reversalDate } }: Sent): string {
  const line = [
    `run ${run} paid ${payDate}: ${state}${reason && ` ${reason}`}`,
    ...(bookedDate && bookedDate !== payDate ? [`booked on ${bookedDate}, not on the pay date`] : []),
    ...(reversalDate ? [`what it replaces was reversed on ${reversalDate}`] : []),
    ...(id ? [`in accounting as ${id}`] : []),
  ].join(', ');
  return line.replace(/[^\x20-\x7e]/g, '?');
}

export const needsAPerson = ({ answer: { state } }: Sent): boolean => state !== 'SAVED' && state !== 'BOOKED';

export const stillToBook = (sent: readonly SentAgain[]): boolean =>
  sent.some(({ booked, answer: { state } }) => booked && state !== 'BOOKED');
