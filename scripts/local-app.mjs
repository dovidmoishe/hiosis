// Start the compiled applications against the configured local development database.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, isIPv4 } from 'node:net';
import { fileURLToPath } from 'node:url';

const api = fileURLToPath(new URL('../apps/api/', import.meta.url));
const web = fileURLToPath(new URL('../apps/web/', import.meta.url));
const apiRequire = createRequire(api + 'package.json');
const webRequire = createRequire(web + 'package.json');
const lan = process.argv[2] === '--lan';
const host = process.argv[3]?.toLowerCase();
const address = process.argv[4];
if (lan && (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.local$/.test(host ?? '') ||
    !isIPv4(address ?? '') || !/^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(address)))
  throw new Error('Supply the .local hostname and private LAN IPv4 address');
const origin = lan ? 'https://' + host + ':4443' : 'http://localhost:4300';
const apiPort = lan ? 4311 : 4301;
const apiBase = 'http://127.0.0.1:' + apiPort + '/api/v1';
const certDir = fileURLToPath(new URL('../.local/lan/' + host + '/', import.meta.url));
const children = new Set();
function stop() {
  for (const child of children) child.kill('SIGTERM');
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

function start(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
  children.add(child);
  return once(child, 'exit').then(([code, signal]) => {
    children.delete(child);
    if (code !== 0 && !['SIGINT', 'SIGTERM'].includes(signal)) throw new Error('Local process failed');
    return signal;
  });
}

try {
  const config = apiRequire('dotenv').parse(readFileSync(api + '.env'));
  const database = process.env.DATABASE_URL ?? config.DATABASE_URL;
  if ((process.env.NODE_ENV ?? config.NODE_ENV) === 'production' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(database).hostname))
    throw new Error('Choose a local development database in apps/api/.env');
  if (!existsSync(api + 'dist/src/main.js') || !existsSync(web + '.next/BUILD_ID'))
    throw new Error('Run pnpm build first');
  for (const [port, bind] of [[lan ? 4443 : 4300, lan ? address : '127.0.0.1'], [apiPort, '127.0.0.1']]) {
    const probe = createServer();
    probe.listen(port, bind);
    await once(probe, 'listening');
    await new Promise(resolve => probe.close(resolve));
  }
  const backend = { LOCAL_PERSISTENT_SIGN_IN: '1', LOCAL_TOURNAMENT_SETUP: '1', DATABASE_URL: database, NODE_ENV: 'development', WEB_ORIGIN: origin, PORT: String(apiPort), STORAGE_DRIVER: 'local' };
  const interrupted = await start(['dist/lib/db/migrate.js'], api, backend);
  if (!interrupted) {
    console.log('Local app at ' + origin);
    await Promise.race([
      start(['dist/src/main.js'], api, backend),
      start(lan ? [fileURLToPath(new URL('./lan-web.mjs', import.meta.url)), address, certDir] : [webRequire.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', '4300'], web,
        { NODE_ENV: 'production', LOCAL_TOURNAMENT_SETUP: '1', WEB_ORIGIN: origin, API_BASE_URL: apiBase }),
    ]);
  }
} finally {
  stop();
}
