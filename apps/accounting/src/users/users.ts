import { addUser as add, type Issued, type Operator, type Ready } from '../../../../libs/signin/src/users.ts';
import { refused, type Refused } from '../refusal.ts';

export { disableUser, issueCode, listUsers, unlinkUser } from '../../../../libs/signin/src/users.ts';
export type { Issued, Listed, Operator } from '../../../../libs/signin/src/users.ts';

const booksSetUp: Ready = async (client, tenant) => {
  const books = await client.query('SELECT 1 FROM books WHERE tenant_id = $1', [tenant]);
  return books.rows.length ? undefined : refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
};

export function addUser(operator: Operator, user: { name: string; provider: string; minutes: number }): Promise<Issued | Refused> {
  return add(operator, { ...user, role: 'owner' }, booksSetUp);
}
