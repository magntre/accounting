import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { foreignDecimals, wireAmount } from '../bank/parts-draft.ts';
import type { Balance, Money } from './opening-file.ts';
import { sendable, type Split, type Typed } from './opening-typed.ts';

export const gatewayCurrencies = ['USD', 'EUR'] as const;

export type Boxes = { readonly amount?: string; readonly worth?: string };
export type Answer = { readonly held?: boolean; readonly boxes?: Readonly<Record<string, Boxes>> };
export type Answers = Readonly<Record<string, Answer>>;
export type AnswerChange = (now: Answer) => Answer;

export const saidHeld = (held: boolean): AnswerChange => (now) => ({ ...now, held });

export const wrote = (currency: string, typed: Boxes): AnswerChange => (now) => ({ ...now, boxes: { ...now.boxes, [currency]: { ...now.boxes?.[currency], ...typed } } });

export const answeredFor = (answers: Answers, code: string, change: AnswerChange): Answers => ({ ...answers, [code]: change(answers[code] ?? {}) });

export type Part = { readonly currency: string; readonly amount: bigint; readonly worth: bigint };
export type Held = { readonly parts: readonly Part[]; readonly left: bigint; readonly wrong: string };

const started = ({ amount, worth }: Boxes = {}) => Boolean(amount?.trim() || worth?.trim());

export function worthWritten(answer: Answer, currency: string, row: bigint, { decimals }: Money): string {
  const boxes = answer.boxes?.[currency];
  if (boxes?.worth !== undefined) return boxes.worth;
  const alone = gatewayCurrencies.every((other) => other === currency || !started(answer.boxes?.[other]));
  return alone && boxes?.amount?.trim() ? wireAmount(row, decimals) : '';
}

const positive = (written: string, decimals: number) => {
  const amount = sendable(written, decimals);
  return amount !== undefined && amount > 0n ? amount : undefined;
};

export function heldAt(answer: Answer, row: bigint, money: Money): Held {
  const parts: Part[] = [];
  let wrong = '';
  for (const currency of gatewayCurrencies) {
    if (!started(answer.boxes?.[currency])) continue;
    const amount = positive(answer.boxes?.[currency]?.amount ?? '', foreignDecimals);
    const worth = positive(worthWritten(answer, currency, row, money), money.decimals);
    if (amount === undefined) wrong ||= `give the amount of ${currency}, above zero`;
    else if (worth === undefined) wrong ||= `give what the ${currency} was worth in ${money.currency}, above zero`;
    else parts.push({ currency, amount, worth });
  }
  const left = parts.reduce((rest, { worth }) => rest - worth, row);
  if (!wrong && !parts.length) wrong = 'say how many US dollars or euros it held';
  if (!wrong && left < 0n) wrong = `what they were worth comes to more than ${formatFigure(String(row), money.decimals)} ${money.currency}`;
  return { parts, left, wrong };
}

export function unanswered(name: string, answer: Answer, row: bigint, money: Money, day: string): string | null {
  if (answer.held === undefined) return `Say whether ${name} held US dollars or euros on ${day}.`;
  if (!answer.held) return null;
  const { wrong } = heldAt(answer, row, money);
  return wrong ? `${name}: ${wrong}.` : null;
}

export const asked = (balances: readonly Balance[], gateways: ReadonlySet<string>): readonly Balance[] =>
  balances.filter(({ code, debit, credit, abroad }) => gateways.has(code) && debit > 0n && credit === 0n && !abroad && balances.filter((other) => other.code === code).length === 1);

export function split(balances: readonly Balance[], gateways: ReadonlySet<string>, answers: Answers, money: Money): readonly Balance[] {
  const held = new Set(asked(balances, gateways));
  return balances.flatMap((balance) => {
    const answer = answers[balance.code];
    if (!held.has(balance) || !answer?.held) return [balance];
    const { parts, left } = heldAt(answer, balance.debit, money);
    return [
      ...(left > 0n ? [{ ...balance, debit: left }] : []),
      ...parts.map(({ currency, amount, worth }) => ({ ...balance, debit: worth, abroad: { currency, amount } })),
    ];
  });
}

export function typedHeld(typed: Typed, gateways: ReadonlySet<string>, { decimals }: Money): readonly Balance[] {
  return [...gateways].flatMap((code) => {
    const { debit = '', credit = '' } = typed.get(code) ?? {};
    const amount = credit.trim() ? undefined : positive(debit, decimals);
    return amount === undefined ? [] : [{ row: 0, rows: [], code, debit: amount, credit: 0n }];
  });
}

export function typedSplit(balances: readonly Balance[], answers: Answers, money: Money): Split {
  const written = (minor: bigint) => wireAmount(minor, money.decimals);
  return new Map(
    balances.flatMap(({ code, debit }) => {
      const answer = answers[code];
      if (!answer?.held) return [];
      const { parts, left } = heldAt(answer, debit, money);
      const remainder = left > 0n ? [[written(left), '', '', '']] : [];
      return [[code, [...remainder, ...parts.map(({ currency, amount, worth }) => [wireAmount(amount, foreignDecimals), '', currency, written(worth)])]] as const];
    }),
  );
}
