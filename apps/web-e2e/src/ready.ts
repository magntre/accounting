import { readFileSync } from 'node:fs';
import { get } from 'node:https';

get({ host: 'localhost', port: 8443, servername: 'pages', ca: readFileSync('/certificates/pages.pem') }, (response) => {
  process.exit(response.statusCode === 200 ? 0 : 1);
}).on('error', () => process.exit(1));
