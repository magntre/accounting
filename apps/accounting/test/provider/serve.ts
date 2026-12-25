import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { text } from 'node:stream/consumers';
import { testProvider } from '../../../../libs/signin/test/provider.ts';

const issuer = 'https://provider:8443';
const provider = testProvider(issuer);
const user = { sub: 'robin', email: 'robin@provider.test' };
const tls = { cert: readFileSync('/certificates/pages.pem'), key: readFileSync('/keys/pages.key') };

createServer(tls, async (request, response) => {
  const url = new URL(request.url ?? '/', issuer);
  if (url.pathname === '/authorize') {
    response.writeHead(303, { location: provider.authorize(url.href, user) }).end();
    return;
  }
  const body = request.method === 'POST' ? await text(request) : undefined;
  const answer = await provider.fetch(url.href, { method: request.method, body });
  response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
}).listen(8443);
