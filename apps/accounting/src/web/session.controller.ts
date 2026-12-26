import { Controller, Delete, Get, HttpCode, Inject, Req, Res } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { routes, shownPermissions, type SessionView } from '../../../../libs/api/src/routes.ts';
import { Database } from '../database/database.ts';
import { decimalsOf } from '../money.ts';
import { SignIn } from '../../../../libs/signin/src/flow.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import { Needs } from './needs.ts';
import { allowed, useSession } from './permissions.ts';
import type { Response } from './response.ts';

export type SignedInRequest = IncomingMessage & { session?: Session; pageLines?: number };

type Books = { businessName: string | null; country: string; currency: string; timeZone: string };

@Controller()
export class SessionController {
  #signIn: SignIn;
  #database: Database;

  constructor(@Inject(SignIn) signIn: SignIn, @Inject(Database) database: Database) {
    this.#signIn = signIn;
    this.#database = database;
  }

  @Get(routes.session)
  @Needs(useSession)
  async session(@Req() request: SignedInRequest): Promise<SessionView> {
    const { tenant, name, role } = request.session!;
    const { businessName, country, currency, timeZone } = await this.#database.withTenant(tenant, async (client) => {
      const { rows } = await client.query<Books>(
        'SELECT country, home_currency AS currency, time_zone AS "timeZone", name AS "businessName" FROM books WHERE tenant_id = $1',
        [tenant],
      );
      return rows[0];
    });
    const permissions = shownPermissions.filter((permission) => allowed(role, permission));
    return { user: { name }, permissions, businessName, country, currency, decimals: decimalsOf(currency), timeZone };
  }

  @Delete(routes.session)
  @HttpCode(204)
  @Needs(useSession)
  async signOut(@Req() request: SignedInRequest, @Res({ passthrough: true }) response: Response): Promise<void> {
    response.setHeader('Set-Cookie', await this.#signIn.signOut(request.session!));
  }
}
