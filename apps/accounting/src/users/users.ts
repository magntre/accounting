import { forgetAuthenticator } from '../../../../libs/signin/src/authenticator.ts';
import { addUser as add, disableUser as disable, unlinkUser as unlink, type Forget, type Issued, type Operator, type Ready } from '../../../../libs/signin/src/users.ts';
import { endAll, type Withdrawal } from '../assistants/connections.ts';
import { refused, type Refused } from '../refusal.ts';

export { issueEnrolmentCode, resealAuthenticators } from '../../../../libs/signin/src/authenticator.ts';
export { issueCode, listUsers } from '../../../../libs/signin/src/users.ts';
export type { Issued, Listed, Operator } from '../../../../libs/signin/src/users.ts';

const booksSetUp: Ready = async (client, tenant) => {
  const books = await client.query('SELECT 1 FROM books WHERE tenant_id = $1', [tenant]);
  return books.rows.length ? undefined : refused({ code: 'no_books', message: 'the books are not set up: run setup first' });
};

export function addUser(operator: Operator, user: { name: string; provider: string; minutes: number }): Promise<Issued | Refused> {
  return add(operator, { ...user, role: 'owner' }, booksSetUp);
}

function shutOut(why: Withdrawal['why']): Forget {
  return async (client, operator, user) => {
    await forgetAuthenticator(client, operator, user);
    await endAll(client, { tenant: operator.tenant, by: { operator: operator.by }, now: operator.now, why }, user);
  };
}

export const unlinkUser = (operator: Operator, user: string): Promise<void | Refused> => unlink(operator, user, shutOut('user_unlinked'));
export const disableUser = (operator: Operator, user: string): Promise<void | Refused> => disable(operator, user, shutOut('user_disabled'));
