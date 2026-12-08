import http from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import engine from '../../apps/web/public/riftfall/engine.js';

const { createBout, advance, finishEvent, tickRate } = engine;
const { GAME_RESULT_SECRET: secret, GAME_RESULT_MATCH_ID: match } = process.env;
const teams = [process.env.GAME_TEAM_ONE, process.env.GAME_TEAM_TWO];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
if (
  ![match, ...teams].every((v) => uuid.test(v ?? '')) ||
  teams[0] === teams[1] ||
  !secret ||
  secret.length < 32
)
  throw Error('Configure the fixture, both team IDs and a fixture secret.');
const base = new URL(
  process.env.HIOSIS_API_URL ?? 'http://127.0.0.1:4301/api/v1/',
);
if (
  base.protocol !== 'https:' &&
  !(
    base.protocol === 'http:' &&
    ['localhost', '127.0.0.1'].includes(base.hostname)
  )
)
  throw Error('Use HTTPS for a remote Hiosis API');
const endpoint = new URL(
  base.href.replace(/\/?$/, '/') + 'matches/' + match + '/',
);
const dir = fileURLToPath(
  new URL('../../apps/web/public/riftfall/', import.meta.url),
);
const store = path.resolve(
  dir,
  '../../../../.local/riftfall-results',
  match + '.json',
);
await mkdir(path.dirname(store), { recursive: true });
let bout = createBout(),
  event,
  delivery = '',
  sending = false,
  starting = false;
try {
  ({ bout, event, delivery } = JSON.parse(await readFile(store, 'utf8')));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}
async function save() {
  await writeFile(store + '.tmp', JSON.stringify({ bout, event, delivery }), {
    mode: 0o600,
  });
  await rename(store + '.tmp', store);
}
// Hiosis stores SHA-256(secret) and verifies HMAC-SHA256 over "timestamp.body".
const key = createHash('sha256').update(secret).digest();
const sign = (timestamp, body) =>
  createHmac('sha256', key).update(timestamp + '.' + body).digest('hex');
// Riftfall's own rule (remaining lives) stays here; Hiosis only sees the winner.
function finishReport(b) {
  const { stocks, outcome } = finishEvent(b);
  return { outcome, scores: stocks, detail: { remainingLives: stocks } };
}
async function publish() {
  if (
    !event ||
    sending ||
    delivery === 'Result published' ||
    delivery === 'Replay ready'
  )
    return;
  sending = true;
  try {
    await save();
    const body = JSON.stringify(event);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const r = await fetch(new URL('game-events/finish', endpoint), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        'X-Game-Timestamp': timestamp,
        'X-Game-Signature': sign(timestamp, body),
      },
      body,
    });
    if (!r.ok) throw Error('Hiosis returned ' + r.status);
    const reply = await r.json();
    if (
      reply.status !==
      (event.outcome === 'draw' ? 'replay_required' : 'published')
    )
      throw Error('Unexpected result acknowledgement');
    delivery = event.outcome === 'draw' ? 'Replay ready' : 'Result published';
    await save();
  } catch (e) {
    delivery = 'Result pending';
    console.error(e.message);
  } finally {
    sending = false;
  }
}
if (!event) bout = createBout();
const inputExpires = [0, 0];
let last = performance.now(),
  carry = 0;
setInterval(() => {
  const now = performance.now();
  carry += ((now - last) * tickRate) / 1000;
  last = now;
  for (let i = 0; i < inputExpires.length; i++) {
    if (now >= inputExpires[i] && bout.fighters[i].mask)
      engine.input(bout, i, 0);
  }
  while (carry >= 1) {
    advance(bout);
    carry--;
  }
  if (bout.phase === 'finished' && !event) {
    event = { eventId: randomUUID(), teams, ...finishReport(bout) };
    delivery = 'Sending result';
    void publish();
  }
}, 16);
setInterval(publish, 3000);
const port = Number(process.env.GAME_PORT ?? 4310);
const origin = 'http://127.0.0.1:' + port;
http
  .createServer(async (req, res) => {
    const reply = (code, body, type = 'text/plain') => {
      res.writeHead(code, {
        'content-type': type,
        'cache-control': 'no-store',
      });
      res.end(body);
    };
    try {
      if (req.headers.host !== new URL(origin).host)
        return reply(403, 'Use the game host address');
      if (req.method === 'GET' && req.url === '/state')
        return reply(
          200,
          JSON.stringify({ bout, delivery }),
          'application/json',
        );
      if (
        req.method === 'GET' &&
        ['/', '/arena.js', '/engine.js', '/render.js'].includes(req.url)
      ) {
        if (req.url === '/')
          return reply(
            200,
            (await readFile(path.join(dir, 'index.html'), 'utf8')).replace(
              '<html lang="en">',
              '<html lang="en" data-connected="true">',
            ),
            'text/html',
          );
        return reply(
          200,
          await readFile(path.join(dir, req.url.slice(1))),
          'application/javascript',
        );
      }
      if (req.method !== 'POST' || req.headers.origin !== origin)
        return reply(403, 'Local controls only');
      if (req.url === '/control/start') {
        if (
          starting ||
          sending ||
          !(bout.phase === 'ready' || delivery === 'Replay ready')
        )
          return reply(409, 'Bout is already active or finished');
        starting = true;
        try {
          const r = await fetch(new URL('market', endpoint), {
            signal: AbortSignal.timeout(8000),
          });
          if (!r.ok) return reply(409, 'Fixture unavailable');
          const market = await r.json();
          if (
            market.matchState !== 'in_progress' ||
            market.state?.phase !== 'closed' ||
            JSON.stringify(market.teams) !== JSON.stringify(teams)
          )
            return reply(
              409,
              'Start the scheduled match in Hiosis and wait for trading to close.',
            );
          bout = createBout();
          bout.phase = 'countdown';
          event = null;
          delivery = '';
          await save();
        } finally {
          starting = false;
        }
        return reply(200, 'Started');
      }
      const controls = /^\/control\/([01])\/(\d{1,2})$/.exec(req.url);
      if (bout.phase === 'fight' && controls && Number(controls[2]) < 64) {
        const slot = Number(controls[1]);
        inputExpires[slot] = performance.now() + 1000;
        engine.input(bout, slot, Number(controls[2]));
        return reply(200, 'OK');
      }
      return reply(409, 'No active bout');
    } catch (e) {
      console.error(e.message);
      return reply(503, 'Game host unavailable');
    }
  })
  .listen(port, '127.0.0.1', () => console.log('Riftfall at ' + origin));
