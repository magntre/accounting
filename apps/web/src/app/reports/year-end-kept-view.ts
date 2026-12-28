import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { Money, NewYearEndVersion, YearEnd, YearEndChange, YearEndPage } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { holdingLines } from '../tax/return-view.ts';
import { figure, today } from './report-texts.ts';
import { yearEndProblem } from './year-end-view.ts';

const checked = { profit: 'the net profit against the profit and loss', balance: 'assets less liabilities against equity' };

const problems = new Map(Object.entries({
  id_used: 'The year was not marked final. Press the button again.',
  year_not_ended: 'The year has not ended yet.',
  no_report_line: 'An account with figures has no report line. Choose it in Settings, Report lines.',
  unbooked: 'A booking up to the end of the year is not in the ledger yet. Press Show to see which.',
  changed_while_reading: 'Something was booked while the figures were read. Press the button again.',
  too_many_versions: 'This year already holds as many kept versions as it can, those taken back counted.',
  note: 'Write the note on one line of at most 200 characters.',
  no_version: 'That version is not there. Press Show to read the year again.',
}));

export function finalProblem(error: ApiError): string {
  const known = error.details.map(({ code }) => problems.get(code)).find(Boolean);
  return known ?? yearEndProblem(error);
}

function blocked(report: YearEndPage, now: string): string {
  if (report.to >= now) return 'It can be marked final once the year has ended.';
  if (report.look.some(({ key }) => key === 'no_report_line')) return 'It cannot be marked final while an account with figures has no report line.';
  if (report.kept.holding.length) return 'It cannot be marked final while these bookings are not in the ledger:';
  if (report.changedWhileReading) return 'Press Show to read the year again before marking it final.';
  return '';
}

export function keptView(report: YearEndPage, timeZone: string, now: string) {
  const decimals = report.decimals ?? 0;
  const shown = (money: Money | null, nothing: string) => (money ? figure(money, decimals) : nothing);
  const on = (at: string) => formatDay(today(timeZone, new Date(at)), 0);
  const { versions, final, changed, moved, holding } = report.kept;
  const counting = versions.find(({ id }) => id === final);
  const failed = report.checks
    .filter(({ difference }) => difference.amount !== '0')
    .map(({ key, difference }) => `The check of ${checked[key]} is out by ${shown(difference, '')}: that is kept with the figures.`);
  const boxes = (list: YearEndChange[], figures: (box: YearEndChange) => string) =>
    list.map((box) => ({
      box: box.box,
      said: `Box ${box.box}, ${box.name}: ${figures(box)}`,
      accounts: box.accounts.map((account) => ({
        code: account.code,
        name: [account.code, account.name].filter(Boolean).join(' '),
        then: shown(account.then, 'None'),
        now: shown(account.now, 'None'),
      })),
    }));
  const inside = `${moved.length === 1 ? 'box' : 'boxes'} ${new Intl.ListFormat('en-NZ').format(moved.map(({ box }) => box))}`;
  const lists = [
    {
      said: counting && `Changed since it was marked final on ${on(counting.at)}.`,
      wrong: true,
      boxes: boxes(changed, (box) => `then ${shown(box.then, 'Not filled')}, now ${shown(box.now, 'Not filled')}`),
    },
    {
      said: changed.length ? `The accounts inside ${inside} have also changed, with no change to the figure:` : `But these accounts inside ${inside} have changed:`,
      wrong: false,
      boxes: boxes(moved, (box) => `${shown(box.now, 'Not filled')}, as it was`),
    },
  ];
  return {
    to: report.to,
    unchanged: counting && !changed.length ? `No box has changed since it was marked final on ${on(counting.at)}.` : '',
    lists: counting ? lists.filter((list) => list.boxes.length) : [],
    blocked: blocked(report, now),
    holding: report.to < now ? holdingLines(holding) : [],
    refused: holding.some(({ state }) => state === 'refused'),
    failed,
    versions: versions.map(({ id, at, by, note, takenBack }) => ({
      id,
      day: on(at),
      said: `Marked final on ${on(at)} by ${by}.`,
      note: note ?? '',
      counts: id === final,
      takenBack: takenBack ? `Taken back on ${on(takenBack.at)} by ${takenBack.by}.` : '',
    })),
  };
}

export type KeptView = ReturnType<typeof keptView>;

export function versionToSend(unsent: NewYearEndVersion | undefined, to: string, note: string, newId: () => string): NewYearEndVersion {
  const typed = note.trim();
  if (unsent && unsent.to === to && (unsent.note ?? '') === typed) return unsent;
  return { id: newId(), to, ...(typed && { note: typed }) };
}
