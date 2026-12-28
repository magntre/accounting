import type { ApiError } from '../api.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { today } from '../reports/report-texts.ts';
import type { BankUploadEntry } from './uploads-api.ts';

const count = (lines: number) => `${lines} ${lines === 1 ? 'line' : 'lines'}`;

export function uploadRows(uploads: readonly BankUploadEntry[], timeZone: string, year: number) {
  const day = (time: string) => formatDay(today(timeZone, new Date(time)), year);
  return uploads.map((upload) => {
    const covered = upload.from && upload.to ? (upload.from === upload.to ? formatDay(upload.from, year) : `${formatDay(upload.from, year)} to ${formatDay(upload.to, year)}`) : 'No lines';
    const removed = upload.removedAt !== null;
    const what = `${upload.source === 'file' ? 'File' : 'Bank feed'} taken in ${day(upload.at)}`;
    return {
      id: upload.id,
      what,
      covered,
      counts: [count(upload.lines), upload.coded ? `${upload.coded} coded` : '', upload.excluded ? `${upload.excluded} left out` : ''].filter(Boolean).join(', '),
      note: removed ? `Removed ${day(upload.removedAt!)}` : upload.source === 'file' && upload.coded ? 'To remove it, first take back its coded lines.' : '',
      removable: !removed && upload.source === 'file' && !upload.coded,
      question: `Remove the ${count(upload.lines)} of ${covered}? They leave the list of lines to code.`,
    };
  });
}

export const removedWords = (lines: number) => `Removed ${count(lines)}.`;

const refusals: Readonly<Record<string, string>> = {
  coded: 'Some of its lines are coded. Take them back on Lines to code first.',
  feed_line: 'The bank feed sends some of its lines too, so it cannot be removed. Leave those lines out instead.',
};

export function removalProblem(error: ApiError): string {
  if (error.status === 403) return 'You do not have permission to remove a bank file. Nothing was removed.';
  if (error.details.some(({ code }) => code === 'no_upload')) return 'It was removed already.';
  const said = error.details.map(({ code }) => (Object.hasOwn(refusals, code) ? refusals[code] : 'This could not be accepted.'));
  if (said.length) return `Nothing was removed. ${said.join(' ')}`;
  if (error.status === 0 || error.status >= 500) return 'We could not tell whether it was removed. Look at the list before doing it again.';
  return 'Nothing was removed. Try again.';
}
