import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';

const policy = "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data:";

const scripts = new Map(Object.entries({
  '/console-error.js': "console.error('planted console error');",
  '/page-error.js': "throw new Error('planted page error');",
  '/outside.js': "fetch('https://elsewhere.invalid/').catch(() => {});",
  '/leave.js': "location.assign('https://elsewhere.invalid/');",
  '/signed-out.js': "fetch('/api/session');",
}));

function page(script: string): string {
  return `<!doctype html><html lang="en"><title>Fixture page</title><link rel="icon" href="data:,"><h1>Fixture page</h1>${script}</html>`;
}

const pages = new Map(Object.entries({
  '/': page(''),
  '/no-image-text': page('<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">'),
  '/small-targets': page('<input type="checkbox" aria-label="First"><input type="checkbox" aria-label="Second">'),
  '/console-error': page('<script src="/console-error.js"></script>'),
  '/page-error': page('<script src="/page-error.js"></script>'),
  '/inline-script': page("<script>document.title = 'ran'</script>"),
  '/outside': page('<script src="/outside.js"></script>'),
  '/leave': page('<script src="/leave.js"></script>'),
  '/signed-out': page('<script src="/signed-out.js"></script>'),
}));

createServer(
  { cert: readFileSync('/certificates/pages.pem'), key: readFileSync('/keys/pages.key') },
  (request, response) => {
    const path = request.url ?? '/';
    const body = scripts.get(path) ?? pages.get(path);
    const missing = path === '/api/session' ? 401 : 404;
    response.writeHead(body === undefined ? missing : 200, {
      'content-type': `${scripts.has(path) ? 'text/javascript' : 'text/html'}; charset=utf-8`,
      'content-security-policy': policy,
    });
    response.end(body);
  },
).listen(8443);
