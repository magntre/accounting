import type { Owed, OwedDocument } from '../../../../../libs/api/src/routes.ts';
import { formatDay, numbered } from '../../../../../libs/web/src/format.ts';
import { figure, standing, unsettledNotes } from './report-texts.ts';

const unsure = (document: OwedDocument) => {
  const name = numbered('Invoice', document.number);
  if (document.voidRefused) return `${name} is voided, but the books did not take that.`;
  if (document.unheld) return `${name} is not in the books.`;
  return BigInt(document.notBooked.amount) !== 0n ? `${name} has a payment that is not in the books.` : '';
};

function tables(documents: readonly OwedDocument[]) {
  const byCurrency = Map.groupBy(documents, (document) => document.currency);
  return [...byCurrency].sort(([left], [right]) => left.localeCompare(right)).map(([currency, held]) => {
    const { decimals } = held[0]!;
    const said = (amount: bigint) => figure({ amount: String(amount), currency }, decimals);
    const owing = (some: readonly OwedDocument[]) => some.reduce((sum, document) => sum + BigInt(document.owing.amount), 0n);
    const late = held.filter((document) => document.dueDate !== null && document.age !== 'notDue');
    return {
      currency,
      caption: `Amounts in ${currency}${decimals === null ? ', in its smallest unit' : ''}`,
      rows: held.map((document) => ({
        id: document.id,
        number: numbered('Invoice', document.number),
        dated: formatDay(document.date, 0),
        due: document.dueDate ? formatDay(document.dueDate, 0) : '',
        late: late.includes(document) ? 'Overdue' : '',
        part: BigInt(document.paid.amount) ? `${figure(document.paid, decimals)} of ${figure(document.total, decimals)} paid` : '',
        owing: figure(document.owing, decimals),
      })),
      owing: said(owing(held)),
      overdue: owing(late) > 0n ? `Of this, ${said(owing(late))} ${currency} is overdue.` : '',
    };
  });
}

export function customerStatementView(report: Owed, customer: string) {
  const documents = report.receivable.contacts.find(({ name }) => name === customer)?.documents ?? [];
  const { refused } = unsettledNotes(report.unsettled, 'the books');
  const reasons = [
    ...documents.map(unsure).filter(Boolean),
    ...(report.receivable.notInBooks ?? [])
      .filter(({ party }) => party === customer)
      .map(({ number }) => `${numbered('Invoice', number)} is not in the books.`),
    ...(report.oneMoment ? [] : ['Bookings were made while this was read. Press Show to read it again.']),
    ...(refused ? [refused] : []),
  ];
  const differs = report.receivable.control
    .filter(({ currency, difference }) => difference.amount !== '0' && documents.some((document) => document.currency === currency))
    .map(({ currency }) => currency);
  return {
    customer,
    day: `As at the end of ${formatDay(report.date, 0)}`,
    standing: standing(report, report.date, 'day'),
    reasons,
    nothing:
      documents.length || reasons.length ? ''
      : customer ? `No open invoice is listed under ${customer} at this day.`
      : 'Choose a customer with Statement on Owed by age.',
    tables: reasons.length ? [] : tables(documents),
    check: differs.length && !reasons.length ? `What all customers owe in ${differs.join(', ')} does not match the books. See why on Owed by age before you send this.` : '',
  };
}
