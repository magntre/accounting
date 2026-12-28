import type { Content, Delivery, HeldReason } from './delivery.ts';

export type BookReason = 'BAD_VALUE' | 'NUMBER_IN_USE' | 'PAYMENT_ID_IN_USE' | 'UNKNOWN_GATEWAY' | 'NO_RATE' | 'BEFORE_OPENING_UNMATCHED' | 'PERIOD_CLOSED' | 'LEDGER_REFUSED';
export type IntakeReason = HeldReason | BookReason | 'PAYMENT_REMOVED' | 'CHANGED' | 'DISMISSED_BEFORE';

export type Kept = {
  newestSentAt?: bigint;
  accepted?: Content;
  held?: { hash: string; reason: IntakeReason; envelope: boolean };
  dismissed?: Record<string, IntakeReason>;
  dueDate?: string;
  leftOut?: boolean;
};

export type Verdict =
  | { outcome: 'STALE' }
  | { outcome: 'UNCHANGED' }
  | { outcome: 'HELD'; reason: IntakeReason; repeat: boolean }
  | { outcome: 'ACCEPTED'; payments: string[] };

const hold = (reason: IntakeReason): Verdict => ({ outcome: 'HELD', reason, repeat: false });

function difference(accepted: Content, given: Content): IntakeReason | undefined {
  const kept = Object.entries(accepted.payments);
  if (kept.some(([key]) => !(key in given.payments))) return 'PAYMENT_REMOVED';
  const changed =
    accepted.fields !== given.fields ||
    (accepted.closed && !given.closed) ||
    kept.some(([key, terms]) => given.payments[key] !== terms);
  return changed ? 'CHANGED' : undefined;
}

function onlyCancelled(accepted: Content, given: Content): boolean {
  const paidNoMore = Object.keys(given.payments).length === Object.keys(accepted.payments).length;
  return given.closed && !accepted.closed && !difference(accepted, given) && paidNoMore;
}

export function judgeDelivery({ newestSentAt, accepted, held, dismissed, leftOut }: Kept, delivery: Delivery): Verdict {
  const { content, sentAt } = delivery;
  const rejected = dismissed?.[content.hash];
  const good = sentAt !== undefined && delivery.contact !== undefined;
  if (rejected && !(good && accepted?.hash === content.hash)) return { outcome: 'HELD', reason: rejected, repeat: true };
  if (held && !held.envelope && held.hash === content.hash) return { outcome: 'HELD', reason: held.reason, repeat: true };
  if (sentAt !== undefined && newestSentAt !== undefined && sentAt < newestSentAt) return { outcome: 'STALE' };
  if (dismissed && !accepted) return hold('DISMISSED_BEFORE');
  if (leftOut && accepted && accepted.hash !== content.hash) {
    return { outcome: 'HELD', reason: 'DISMISSED_BEFORE', repeat: onlyCancelled(accepted, content) };
  }
  if (sentAt === undefined || !delivery.contact) return hold('BAD_VALUE');
  if (accepted?.hash === content.hash) return { outcome: 'UNCHANGED' };
  const reason = (accepted && (delivery.removed ? 'PAYMENT_REMOVED' : difference(accepted, content))) ?? delivery.held ?? (delivery.again && 'DISMISSED_BEFORE');
  if (reason) return hold(reason);
  const payments = Object.keys(content.payments).filter((key) => !(accepted && key in accepted.payments));
  return { outcome: 'ACCEPTED', payments };
}
