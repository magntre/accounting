import type { Database } from '../../../../libs/database/src/database.ts';
import type { SignIn } from '../../../../libs/signin/src/flow.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import { noteFailure } from '../../../../libs/signin/src/web/response.ts';
import { signInRoutes, type Providers, type SignInStart } from '../../../../libs/web/src/routes.ts';
import { permissionsOf } from '../access/permissions.ts';
import type { SessionView } from '../views/session.ts';
import { dayRoutes } from './days.ts';
import { payRunRoutes } from './pay-runs.ts';
import { peopleRoutes } from './people.ts';
import { anyone, json, signedIn, type Route } from './routes.ts';

export type Api = {
  signIn: Pick<SignIn, 'providers' | 'begin' | 'finish' | 'signOut'>;
  database: Database;
  probe: () => Promise<unknown>;
};

export function api({ signIn, database, probe }: Api): Record<string, Route> {
  return {
    'GET /healthz': {
      needs: anyone,
      act: async (_request, response) => {
        try {
          await probe();
        } catch (cause) {
          throw new ApiError('unavailable', { cause });
        }
        json(response, { status: 'ok' });
      },
    },
    [`GET /${signInRoutes.providers}`]: {
      needs: anyone,
      act: async (_request, response) => json(response, { providers: signIn.providers() } satisfies Providers),
    },
    [`POST /${signInRoutes.signIn}`]: {
      needs: anyone,
      act: async (request, response) => {
        const { redirect, cookie } = await signIn.begin(request.body);
        response.setHeader('Set-Cookie', cookie);
        json(response, { redirect } satisfies SignInStart);
      },
    },
    'GET /auth/callback': {
      needs: anyone,
      act: async (request, response) => {
        const { location, cookies, failure } = await signIn.finish(request.url ?? '/', request.headers.cookie);
        if (failure) noteFailure(response, failure.code, failure.error);
        response.writeHead(303, { Location: location, 'Set-Cookie': cookies }).end();
      },
    },
    [`GET /${signInRoutes.session}`]: {
      needs: signedIn,
      act: async (_request, response, { tenant, name, role }) => {
        const timeZone = await database.withTenant(tenant, async (client) => {
          const { rows } = await client.query<{ time_zone: string }>('SELECT time_zone FROM employers WHERE tenant_id = $1', [tenant]);
          return rows[0]!.time_zone;
        });
        json(response, { user: { name }, permissions: permissionsOf(role), timeZone } satisfies SessionView);
      },
    },
    [`DELETE /${signInRoutes.session}`]: {
      needs: signedIn,
      act: async (_request, response, session) => {
        response.setHeader('Set-Cookie', await signIn.signOut(session));
        response.statusCode = 204;
        response.end();
      },
    },
    ...dayRoutes(database),
    ...payRunRoutes(database),
    ...peopleRoutes(database),
  };
}
