import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const requireWeb = createRequire(new URL('../apps/web/package.json', import.meta.url));
const origin = new URL(process.env.WEB_ORIGIN);
const app = requireWeb('next')({ dev: false, dir: process.cwd(), hostname: origin.hostname, port: Number(origin.port) });
await app.prepare();
const handle = app.getRequestHandler();
const certDir = process.argv[3];
const server = createServer({
  key: readFileSync(join(certDir, 'server.key')),
  cert: readFileSync(join(certDir, 'server.pem')),
}, (request, response) => {
  if (request.headers.host?.toLowerCase() !== origin.host) {
    response.writeHead(421).end();
    return;
  }
  handle(request, response);
});
server.listen(Number(origin.port), process.argv[2]);
