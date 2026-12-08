import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

test(
  'connected host gates kickoff, releases lost inputs and retries an authenticated finish',
  { timeout: 25000 },
  async () => {
    const fixture = randomUUID(),
      secret = randomUUID(),
      teams = [randomUUID(), randomUUID()];
    let phase = 'open';
    const finishes = [];
    const api = createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/matches/' + fixture + '/market') {
        res.end(
          JSON.stringify({
            matchState: 'in_progress',
            state: { phase },
            teams,
          }),
        );
        return;
      }
      if (
        req.url === '/matches/' + fixture + '/game-events/finish' &&
        req.method === 'POST'
      ) {
        let body = '';
        for await (const chunk of req) body += chunk;
        const timestamp = req.headers['x-game-timestamp'];
        const key = createHash('sha256').update(secret).digest();
        if (
          Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
          req.headers['x-game-signature'] !==
            createHmac('sha256', key)
              .update(timestamp + '.' + body)
              .digest('hex')
        ) {
          res.writeHead(401);
          res.end('{}');
          return;
        }
        finishes.push(JSON.parse(body));
        if (finishes.length === 1) res.writeHead(503);
        res.end(JSON.stringify({ status: 'published' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    api.listen(0, '127.0.0.1');
    await once(api, 'listening');
    const probe = createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const gamePort = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    const origin = 'http://127.0.0.1:' + gamePort;
    const host = spawn(
      process.execPath,
      [fileURLToPath(new URL('host.mjs', import.meta.url))],
      {
        env: {
          ...process.env,
          GAME_PORT: String(gamePort),
          GAME_RESULT_MATCH_ID: fixture,
          GAME_RESULT_SECRET: secret,
          GAME_TEAM_ONE: teams[0],
          GAME_TEAM_TWO: teams[1],
          HIOSIS_API_URL: 'http://127.0.0.1:' + api.address().port + '/',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const post = (action) =>
      fetch(origin + '/control/' + action, {
        method: 'POST',
        headers: { Origin: origin },
      });
    const state = async () => (await fetch(origin + '/state')).json();
    try {
      await once(host.stdout, 'data');
      assert.equal((await post('start')).status, 409);
      phase = 'closed';
      assert.equal((await post('start')).status, 200);
      while ((await state()).bout.phase !== 'fight') await delay(100);
      assert.equal((await post('0/8')).status, 200);
      await delay(1250);
      assert.equal((await state()).bout.fighters[0].mask, 0);
      while ((await state()).bout.phase === 'fight') {
        assert.equal((await post('1/2')).status, 200);
        await delay(200);
      }
      while ((await state()).delivery !== 'Result published') await delay(150);
      assert.equal(finishes.length, 2);
      assert.deepEqual(finishes[1], finishes[0]);
      assert.deepEqual(finishes[0].teams, teams);
      assert.deepEqual(finishes[0].scores, [2, 0]);
      assert.deepEqual(finishes[0].detail, { remainingLives: [2, 0] });
      assert.equal(finishes[0].stocks, undefined);
      assert.equal(finishes[0].outcome, 'first');
      assert.equal((await post('start')).status, 409);
    } finally {
      const stopped = once(host, 'exit');
      host.kill();
      await stopped;
      api.closeAllConnections();
      await new Promise((resolve) => api.close(resolve));
      await rm(
        new URL(
          '../../.local/riftfall-results/' + fixture + '.json',
          import.meta.url,
        ),
        { force: true },
      );
    }
  },
);
