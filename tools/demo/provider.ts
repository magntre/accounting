import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { text } from 'node:stream/consumers';
import { testProvider } from '../../libs/signin/test/provider.ts';

const port = Number(process.env.DEMO_SIGNIN_PORT);
const issuer = process.env.DEMO_SIGNIN_ISSUER ?? `https://localhost:${port}`;
const provider = testProvider(issuer);
const user = { sub: 'demo-user', email: 'demo@demo.invalid' };
const tls = { cert: readFileSync('/web/server.pem'), key: readFileSync('/web/server.key') };

createServer(tls, async (request, response) => {
  const url = new URL(request.url ?? '/', issuer);
  if (url.pathname === '/authorize') {
    response.writeHead(303, { location: provider.authorize(url.href, user) }).end();
    return;
  }
  const body = request.method === 'POST' ? await text(request) : undefined;
  const answer = await provider.fetch(url.href, { method: request.method, body });
  response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
}).listen(port);
