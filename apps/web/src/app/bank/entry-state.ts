import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import type { EarlierPart } from '../../../../../libs/api/src/routes.ts';
import { codingChoices, codingPlan, saveCoding, type Annotation, type CodingChoices, type CodingPlan } from './coding-api.ts';
import { codingProblems, onItsWay, partWords, shareRefused, unfinishedText } from './coding-texts.ts';
import { billedNote, documentsOf, options, fitting, matching, transferOptions } from './find.ts';
import { unrated } from '../rates/rates-texts.ts';
import { codeLabels } from '../tax/nz-boxes.ts';
import { homePayout, entered, lastUsed, foreignDecimals, restInLast, sent, sameShare, signedAs, sharedAmount, split, typedAmount, typedFields, wireAmount, remaining, type Entered } from './parts-draft.ts';

export type EntryState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly problems: readonly string[] }
  | {
      readonly kind: 'ready';
      readonly choices: CodingChoices;
      readonly parts: readonly Entered[];
      readonly payee: string | undefined;
      readonly note: string;
      readonly plan: CodingPlan | undefined;
      readonly problems: readonly string[];
      readonly unrated?: readonly string[] | undefined;
      readonly waiting?: boolean;
      readonly busy: boolean;
    };

export type Typed = Pick<Extract<EntryState, { kind: 'ready' }>, 'parts' | 'payee' | 'note'>;

export type Line = { readonly id: string; readonly amount: bigint; readonly currency: string; readonly decimals: number; readonly text: string; readonly date: string };

export type Made = { readonly payee: string; readonly to: string; readonly state: 'pending' | 'booked' };

export type Outcome = { readonly booked: Made } | 'stays' | { readonly gone: string };

const cleared = { problems: [], unrated: undefined, waiting: false };

const gone = new Set(['coded', 'excluded', 'held', 'gone', 'no_line']);

function relabelled(choices: CodingChoices, parts: readonly Entered[], line: Line): readonly Entered[] {
  const labels = options(choices, [], line);
  return parts.map((part) => {
    const { pays } = part;
    if (!pays || !('document' in pays)) return part;
    const label = labels.find((each) => 'document' in each.pays && each.pays.document === pays.document)?.label;
    return label === undefined ? part : { ...part, find: label };
  });
}

function gatewaysHolding({ accounts }: CodingChoices, amount: bigint): ReadonlySet<string> {
  return new Set(amount > 0n ? accounts.filter(({ holds }) => holds?.length).map(({ code }) => code) : []);
}

const paidTo = (pays: Entered['pays']) => (pays && 'account' in pays ? pays.account : undefined);

export const takesShare = ({ pays, payout }: Entered) =>
  !(pays && 'document' in pays && pays.currency) && (!payout || payout === homePayout);

function started(choices: CodingChoices, line: Line): Entered {
  const empty = entered(line.amount < 0n ? -line.amount : line.amount, line.decimals);
  if (!choices.again || fitting(choices, line).length) return empty;
  return asCoded(choices, line, empty, choices.again) ?? empty;
}

function asCoded(choices: CodingChoices, line: Line, part: Entered, earlier: NonNullable<CodingChoices['again']>): Entered | undefined {
  const account = options(choices, [], line).find(({ pays }) => 'account' in pays && pays.account === earlier.account);
  if (!account) return undefined;
  const from = { date: earlier.date, text: earlier.text };
  const code = choices.taxCodes.find((each) => each.code === earlier.tax);
  const tax = code?.code ?? '';
  const reason = code?.reasons.find((each) => each.code === earlier.reason)?.code ?? '';
  return { ...part, find: account.label, pays: account.pays, tax, reason, supplyInfo: '', again: from, filled: code && from };
}

function splitAsBefore(choices: CodingChoices, line: Line, part: Entered, { date, text, parts }: NonNullable<CodingChoices['split']>) {
  const [first, second, more] = parts;
  if (!first || !second || more) return undefined;
  const earlier = BigInt(first.amount);
  const { share, rest, exact, of } = sameShare(earlier, earlier + BigInt(second.amount));
  const amount = of(line.amount);
  if (typeof amount !== 'bigint') return undefined;
  const one = asCoded(choices, line, { ...part, amount: wireAmount(amount, line.decimals), typed: true, share: exact ? share : undefined }, { ...first, date, text });
  const two = asCoded(choices, line, entered(0n, line.decimals), { ...second, date, text });
  return one && two && { date, text, account: `${share} ${one.find}, ${rest} ${two.find}`, filled: [one, { ...two, again: undefined, filled: undefined }] };
}

export function fromEarlier(choices: CodingChoices, line: Line): { readonly parts: readonly Entered[]; readonly lost: readonly string[] } | undefined {
  const earlier = choices.earlier?.parts;
  if (!earlier) return undefined;
  const known = [...options(choices, [], line), ...transferOptions(choices, line.amount)];
  const lost: string[] = [];
  const whole = earlier.length === 1 && changedSince(choices, line);
  const parts = earlier.map((part) => asBefore(choices, line, known, whole ? { ...part, amount: String(line.amount) } : part, lost));
  return { parts, lost: [...new Set(lost)] };
}

const changedSince = ({ earlier }: CodingChoices, line: Line) => !!earlier?.parts && earlier.parts.reduce((sum, { amount }) => sum + BigInt(amount), 0n) !== line.amount;

export function leftByChange(choices: CodingChoices, line: Line, parts: readonly Entered[]): bigint | undefined {
  if (!changedSince(choices, line)) return undefined;
  if (parts.length < 2) return 0n;
  const left = remaining(line.amount, parts.map(({ amount }) => {
    const typed = typedAmount(amount, line.decimals);
    return typed === undefined ? undefined : signedAs(line.amount, typed);
  }));
  return left === undefined ? 0n : signedAs(line.amount, left);
}

export type EarlierField = '.pays input' | '.shared input' | 'button[type="submit"]' | `[data-part="${number}"] ${'.pays input' | '.tax' | '.reason'}`;

const emptyIn = ({ registered, taxCodes }: CodingChoices, { pays, tax, reason }: Entered, before: EarlierPart | undefined) => {
  if (!pays) return '.pays input';
  if (!registered || !before || !('account' in before)) return undefined;
  if (before.tax && !tax) return '.tax';
  return before.reason && !reason && taxCodes.some(({ code, reasons }) => code === tax && reasons.length) ? '.reason' : undefined;
};

export function earlierFocus(choices: CodingChoices, line: Line, parts: readonly Entered[]): EarlierField | undefined {
  const { earlier } = choices;
  if (!earlier?.parts) return undefined;
  for (const [index, part] of parts.entries()) {
    const empty = emptyIn(choices, part, earlier.parts[index]);
    if (empty) return `[data-part="${index}"] ${empty}`;
  }
  if (leftByChange(choices, line, parts)) return '.shared input';
  return earlier.refused ? 'button[type="submit"]' : '.pays input';
}

function asBefore(choices: CodingChoices, line: Line, known: ReturnType<typeof options>, part: EarlierPart, lost: string[]): Entered {
  const empty = { ...entered(0n, line.decimals), amount: wireAmount(signedAs(line.amount, BigInt(part.amount)), line.decimals), typed: true };
  const found = known.find(({ pays }) => {
    if ('document' in part) return 'document' in pays && pays.document === part.document;
    if ('transfer' in part) return 'transfer' in pays && pays.transfer === part.transfer;
    return 'account' in pays && pays.account === part.account;
  });
  if (!found) lost.push('document' in part ? `${part.kind} ${part.number}` : `account ${'transfer' in part ? part.transfer : part.account} ${part.name}`);
  const paying = found && ('transfer' in part && part.other ? { transfer: part.transfer, other: part.other } : found.pays);
  const filled = { ...empty, find: found?.label ?? '', pays: paying };
  if (!('account' in part) || !part.tax) return filled;
  const code = choices.taxCodes.find((each) => each.code === part.tax);
  if (!code) {
    lost.push(`GST code ${codeLabels[part.tax] ?? part.tax}`);
    return filled;
  }
  const reason = code.reasons.find((each) => each.code === part.reason)?.code ?? '';
  if (part.reason && !reason) lost.push(`GST reason ${part.reason}`);
  const supplyInfo = part.supplyInfo === 'held' || part.supplyInfo === 'not_held' ? part.supplyInfo : '';
  return { ...filled, tax: code.code, reason, supplyInfo };
}

export function offered(choices: CodingChoices, line: Line, parts: readonly Entered[]) {
  const { alike, split } = choices;
  const [part] = parts;
  if (parts.length !== 1 || !part || part.find || fitting(choices, line).length || choices.transfers?.waiting.length) return undefined;
  if (!alike) return split && splitAsBefore(choices, line, part, split);
  const filled = asCoded(choices, line, part, alike);
  return filled && { ...alike, account: filled.find, filled: [filled] };
}

export function transferHints(choices: CodingChoices, line: Line, parts: readonly Entered[]) {
  const { transfers } = choices;
  const [part] = parts;
  const fits = matching(choices, line).length === 1;
  const pays = part?.pays;
  const moving = pays && 'transfer' in pays ? pays : undefined;
  if (!transfers || parts.length !== 1 || !part || (fits && !moving)) return { waiting: [], coded: [] };
  const used = moving?.other;
  const offeredElsewhere = fits || transfers.waiting.length > 0 || part.again !== undefined || offered(choices, line, parts) !== undefined;
  return { waiting: transfers.waiting.filter((side) => side.line !== used), coded: offeredElsewhere ? [] : transfers.coded };
}

export function soleOffer(choices: CodingChoices, line: Line, parts: readonly Entered[]): 'match' | 'earlier' | 'move' | undefined {
  const [part] = parts;
  if (parts.length !== 1 || !part || part.find || part.pays || part.again || billedNote(choices, line, parts)?.account) return undefined;
  const offers = [
    ...matching(choices, line).map(() => 'match' as const),
    ...(offered(choices, line, parts) ? ['earlier' as const] : []),
    ...transferHints(choices, line, parts).waiting.map(() => 'move' as const),
  ];
  return offers.length === 1 ? offers[0] : undefined;
}

export function firstAsked(state: EntryState): 'pays' | 'tax' | 'go' {
  if (state.kind !== 'ready') return 'pays';
  const part = state.parts[0];
  if (!part?.again || (state.choices.registered && !part.tax)) return 'pays';
  if (state.choices.accounts.some(({ code, holds }) => holds?.length && code === paidTo(part.pays))) return 'pays';
  const asks = state.choices.taxCodes.some(({ code, supplyInfo }) => code === part.tax && supplyInfo);
  return asks && !part.supplyInfo ? 'tax' : 'go';
}

export function stillAsked(state: EntryState): 'tax' | 'go' | undefined {
  if (state.kind !== 'ready') return undefined;
  const part = state.parts[0];
  if (!part?.pays) return undefined;
  return state.choices.registered && !part.tax && 'account' in part.pays ? 'tax' : 'go';
}

const documentIn = (pays: Entered['pays']) => (pays && 'document' in pays ? pays.document : undefined);

function annotation(payee: string, note: string): Annotation {
  const name = payee.trim();
  const words = note.trim();
  return { ...(name && { contact: { name } }), ...(words && { note: words }) };
}

export function payeeName({ payee, parts, choices }: Pick<Extract<EntryState, { kind: 'ready' }>, 'payee' | 'parts' | 'choices'>): string {
  if (payee !== undefined) return payee;
  if (parts.some(({ pays }) => pays && 'transfer' in pays)) return '';
  const paid = parts.flatMap(({ pays }) => (pays && 'document' in pays ? [documentsOf(choices).find(({ id }) => id === pays.document)?.party ?? ''] : []));
  if (!paid.length) return choices.last?.contact?.name ?? '';
  return new Set(paid).size === 1 ? paid[0]! : '';
}

export function paidInto(choices: CodingChoices, parts: readonly Entered[]): string {
  const [part] = parts;
  if (parts.length > 1) return `${parts.length} ${parts.every(({ pays }) => pays && 'account' in pays) ? 'accounts' : 'parts'}`;
  const pays = part?.pays;
  if (!pays) return '';
  if ('document' in pays) {
    const paid = documentsOf(choices).find(({ id }) => id === pays.document);
    return paid ? `${paid.kind} ${paid.number}` : '';
  }
  const code = 'transfer' in pays ? pays.transfer : pays.account;
  const named = ('transfer' in pays ? choices.transfers?.accounts : choices.accounts)?.find((each) => each.code === code);
  return named ? `${named.code} ${named.name}` : code;
}

function failure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  throw error;
}

export class EntryStore {
  readonly #api: Api;
  readonly #line: Line;
  readonly #state = signal<EntryState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();

  readonly #typed: Map<string, Typed>;

  constructor(api: Api, line: Line, typed: Map<string, Typed>) {
    this.#api = api;
    this.#line = line;
    this.#typed = typed;
  }

  async load(): Promise<void> {
    this.#state.set({ kind: 'loading' });
    const { id } = this.#line;
    try {
      const choices = await codingChoices(this.#api, id);
      const kept = this.#typed.get(id);
      const { earlier } = choices;
      const parts = kept ? relabelled(choices, kept.parts, this.#line) : (fromEarlier(choices, this.#line)?.parts ?? [started(choices, this.#line)]);
      const payee = kept ? kept.payee : earlier && (earlier.payee ?? '');
      const note = kept ? kept.note : (earlier?.note ?? '');
      this.#state.set({ kind: 'ready', choices, parts, payee, note, plan: undefined, problems: [], busy: false });
    } catch (error) {
      this.#state.set({ kind: 'failed', problems: codingProblems(failure(error), false) });
    }
  }

  #whole(pays: Entered['pays']): string {
    const now = this.#state();
    if (now.kind !== 'ready' || !pays || !('document' in pays) || pays.currency === undefined) return '';
    const paid = documentsOf(now.choices).find(({ id }) => id === pays.document);
    return paid ? wireAmount(BigInt(paid.outstanding.amount), foreignDecimals) : '';
  }

  #filled(part: Entered, pays: Entered['pays']): Partial<Entered> {
    const now = this.#state();
    if (now.kind !== 'ready' || !pays || !('account' in pays)) return {};
    const account = now.choices.accounts.find(({ code }) => code === pays.account);
    const from = account?.last ?? (account?.usual && { tax: account.usual.tax, usual: account.usual.of });
    return lastUsed(part, now.choices.taxCodes.some(({ code }) => code === from?.tax) ? from : undefined);
  }

  change(index: number, patch: Partial<Entered>): void {
    this.#edit((parts) =>
      parts.map((part, at) => {
        if (at !== index) return part;
        const another = 'pays' in patch && documentIn(patch.pays) !== documentIn(part.pays);
        const moved = 'pays' in patch && paidTo(patch.pays) !== paidTo(part.pays);
        return { ...part, ...(another && { settles: this.#whole(patch.pays) }), ...(moved && { payout: '', taken: '', fee: '', feeAccount: '' }), ...('pays' in patch && { again: undefined }), ...('amount' in patch && { share: undefined }), ...('tax' in patch && { filled: undefined }), ...(typedFields.some((field) => field in patch) && { typed: true }), ...this.#filled(part, patch.pays), ...patch };
      }),
    );
  }

  share(marked = false): void {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return;
    const [first, rest, more] = now.parts;
    if (!first || !rest || more || !takesShare(first)) return;
    if (marked && first.share) return;
    const typed = first.amount.trim();
    const text = marked && !typed.endsWith('%') ? `${typed}%` : typed;
    const amount = sharedAmount(this.#line.amount, text);
    if (amount === undefined && !marked) return;
    if (amount === undefined || amount === 'refused') this.#state.set({ ...now, ...cleared, plan: undefined, problems: [shareRefused] });
    else this.#edit(() => [{ ...first, amount: wireAmount(amount, this.#line.decimals), typed: true, share: text }, { ...rest, typed: false }]);
  }

  repeat(): void {
    const now = this.#state();
    const earlier = now.kind === 'ready' ? offered(now.choices, this.#line, now.parts) : undefined;
    if (earlier) this.#edit(() => earlier.filled);
  }

  describe(about: { readonly payee?: string; readonly note?: string }): void {
    const now = this.#state();
    if (now.kind === 'ready' && !now.busy) this.#keep({ ...now, ...about, plan: undefined, ...cleared });
  }

  split(): void {
    this.#edit((parts) => split(this.#line.amount, parts, this.#line.decimals));
  }

  remove(index: number): void {
    this.#edit((parts) => (parts.length > 1 ? parts.filter((_, at) => at !== index) : parts));
  }

  async go(): Promise<Outcome> {
    const now = this.#state();
    if (now.kind !== 'ready' || now.busy) return 'stays';
    const { id, amount, decimals } = this.#line;
    const parts = sent(amount, now.parts, decimals, now.choices.registered, gatewaysHolding(now.choices, amount));
    if (!Array.isArray(parts)) {
      const over = now.parts.length === 2 && sharedAmount(amount, now.parts[0]!.amount) === 'refused';
      this.#state.set({ ...now, ...cleared, problems: [over ? shareRefused : unfinishedText(parts, decimals, now.parts.length > 1)] });
      return 'stays';
    }
    const about = annotation(payeeName(now), now.note);
    this.#state.set({ ...now, ...cleared, busy: true });
    try {
      if (now.plan) {
        const state = await saveCoding(this.#api, id, parts, about, now.plan.plan, now.plan.moved?.bookedOn);
        this.#typed.delete(id);
        return { booked: { payee: about.contact?.name ?? this.#line.text, to: paidInto(now.choices, now.parts), state } };
      }
      const plan = await codingPlan(this.#api, id, parts, about);
      this.#state.set({ ...now, ...cleared, plan, busy: false });
    } catch (error) {
      const found = failure(error);
      const left = found.details.find(({ code }) => gone.has(code));
      if (left) {
        this.#typed.delete(id);
        return { gone: codingProblems(new ApiError(found.status, found.code, found.requestId, [left]), false)[0]! };
      }
      if (!found.details.length) {
        this.#state.set({ ...now, ...cleared, problems: codingProblems(found, now.plan !== undefined, undefined, now.parts.length > 1), busy: false });
        return 'stays';
      }
      const choices = await codingChoices(this.#api, id).catch((again: unknown) => (failure(again), now.choices));
      const problems = codingProblems(found, false, partWords(choices, now.parts), now.parts.length > 1);
      this.#state.set({ ...now, choices, parts: relabelled(choices, now.parts, this.#line), plan: undefined, problems, unrated: unrated(found.details), waiting: onItsWay(found), busy: false });
    }
    return 'stays';
  }

  #edit(change: (parts: readonly Entered[]) => readonly Entered[]): void {
    const now = this.#state();
    if (now.kind === 'ready' && !now.busy) this.#keep({ ...now, parts: restInLast(this.#line.amount, change(now.parts), this.#line.decimals), plan: undefined, ...cleared });
  }

  #keep(next: Extract<EntryState, { kind: 'ready' }>): void {
    const { parts, payee, note } = next;
    this.#typed.set(this.#line.id, { parts, payee, note });
    this.#state.set(next);
  }
}
