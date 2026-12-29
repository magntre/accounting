import { creditUndone } from '../documents/credited.ts';

export const claimedTax = (due: string, column = 'home_tax') =>
  `(CASE ${due}.kind WHEN 'adjustment' THEN -${due}.${column} ELSE ${due}.${column} END)`;

export const dueCode = (due: string, row: string) =>
  `CASE ${due}.kind WHEN 'adjustment' THEN 'input_adjustment' WHEN 'bad_debt' THEN 'bad_debt' WHEN 'recovery' THEN 'bad_debt_recovered' ELSE ${row}.code END`;

export const onReturn = (due: string, column: string) => `(CASE ${due}.kind WHEN 'bad_debt' THEN -${due}.${column} ELSE ${due}.${column} END)`;

const adjusting = (due: string) => `FROM tax_rows b
  JOIN credit_notes n ON n.tenant_id = b.tenant_id AND n.document_id = b.document_id
  JOIN postings q ON q.tenant_id = n.tenant_id AND q.id = n.posting_id AND q.state <> 'refused' AND NOT ${creditUndone('q')}
  JOIN tax_dues j ON j.tenant_id = q.tenant_id AND j.posting_id = q.id
  WHERE b.tenant_id = ${due}.tenant_id AND b.id = ${due}.tax_row_id
    AND (j.kind = 'adjustment' AND j.tax_row_id = b.id
      OR j.kind IN ('ordinary', 'bad_debt', 'recovery') AND EXISTS (SELECT FROM postings mine
        JOIN credit_lines l ON l.tenant_id = n.tenant_id AND l.credit_id = n.id
        JOIN tax_rows a ON a.tenant_id = l.tenant_id AND a.document_id = l.document_id AND a.position = l.position
        JOIN tax_dues m ON m.tenant_id = a.tenant_id AND m.tax_row_id = a.id AND m.posting_id = mine.id
        WHERE mine.tenant_id = n.tenant_id AND mine.id = ${due}.posting_id AND coalesce(mine.made_at, mine.created_at) < coalesce(q.made_at, q.created_at)))`;

export const adjustedBy = (posting: string) => `(SELECT json_build_object('id', c.id, 'number', c.number) FROM tax_dues d,
  LATERAL (SELECT n.id, n.number, coalesce(q.made_at, q.created_at) AS made ${adjusting('d')}) c
  WHERE d.tenant_id = ${posting}.tenant_id AND d.posting_id = ${posting}.id ORDER BY c.made DESC, c.id LIMIT 1)`;

export const fromCredit = (due: string) => `EXISTS (SELECT FROM postings k
  WHERE k.tenant_id = ${due}.tenant_id AND k.id = ${due}.posting_id AND k.kind = 'credit')`;

export const share = (part: bigint, of: bigint, whole: bigint) => (2n * part * of + whole) / (2n * whole);

export type Claim = { id: string; taxRow: string; date: string; gross: bigint; tax: bigint; homeGross: bigint; homeTax: bigint };
export type Unclaimed = Pick<Claim, 'gross' | 'tax' | 'homeGross' | 'homeTax'>;

export function reducing(claims: readonly Claim[], credited: Unclaimed, date: string): Claim[] {
  const left = { ...credited };
  const part = (amount: bigint, taken: bigint, of: bigint) => (taken === of ? amount : share(amount, taken, of));
  const reductions: Claim[] = [];
  for (const claim of claims) {
    if (!left.gross && !left.tax) break;
    const gross = claim.gross < left.gross ? claim.gross : left.gross;
    const homeGross = gross === left.gross ? left.homeGross : part(left.homeGross, gross, left.gross);
    const tax = part(left.tax, gross, left.gross);
    const homeTax = part(left.homeTax, gross, left.gross);
    reductions.push({
      id: claim.id,
      taxRow: claim.taxRow,
      date: date > claim.date ? date : claim.date,
      gross: -gross,
      tax: -tax,
      homeGross: -homeGross,
      homeTax: -homeTax,
    });
    left.gross -= gross;
    left.tax -= tax;
    left.homeGross -= homeGross;
    left.homeTax -= homeTax;
  }
  if (left.gross || left.tax || left.homeGross || left.homeTax) {
    throw new Error('the payments found hold less than the money credited, so its GST would be lost');
  }
  return reductions;
}

export const clamped = (value: bigint, to: bigint) => {
  const [low, high] = to < 0n ? [to, 0n] : [0n, to];
  return value < low ? low : value > high ? high : value;
};
