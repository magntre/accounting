import { formatDay } from '../../../../../libs/web/src/format.ts';
import { reportProblem } from '../reports/report-texts.ts';
import { stateWords } from './filing-view.ts';
import { boxViews, lateItems, resultWords } from './return-view.ts';
import type { ApiError } from '../api.ts';
import type { TaxReturn } from '../../../../../libs/api/src/routes.ts';

export function filedView(record: TaxReturn, decimals: number) {
  const { period, boxes, changeOnly, reference, note, lines, late } = record;
  const counting = [...lines, ...lateItems(late)];
  return {
    title: `${formatDay(period.start, 0)} to ${formatDay(period.end, 0)}. ${stateWords(record)}.`,
    changeOnly,
    reference: reference ?? '',
    note: note ?? '',
    result: boxes ? resultWords(boxes['15']!, decimals) : '',
    boxes: boxes && boxViews(boxes, counting, decimals),
    reasons: late.flatMap(({ items }) => items.flatMap(({ id, date, reason }) => (reason ? [{ id, words: `${formatDay(date, 0)}: ${reason}` }] : []))),
  };
}

export function filedProblem(error: ApiError): string {
  return error.status === 404 ? 'There is no such recorded return.' : reportProblem(error);
}
