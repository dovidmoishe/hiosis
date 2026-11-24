import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';

// Real production Next -> Nest -> isolated PostgreSQL. Only initial test-session
// provisioning is synthetic; there is no runtime login bypass or provider fixture.
const root = fileURLToPath(new URL('../', import.meta.url));
const apiDir = fileURLToPath(new URL('../apps/api/', import.meta.url));
const webDir = fileURLToPath(new URL('../apps/web/', import.meta.url));
const apiRequire = createRequire(
  new URL('../apps/api/package.json', import.meta.url),
);
const webRequire = createRequire(
  new URL('../apps/web/package.json', import.meta.url),
);
apiRequire('dotenv').config({ path: `${apiDir}.env`, quiet: true });
const { Pool } = apiRequire('pg');
const { drizzle } = apiRequire('drizzle-orm/node-postgres');
const { migrate } = apiRequire('drizzle-orm/node-postgres/migrator');
const { eq } = apiRequire('drizzle-orm');
const schema = apiRequire(`${apiDir}dist/lib/db/schema.js`);
const address = new URL(process.env.DATABASE_URL);
assert.notEqual(process.env.NODE_ENV, 'production');
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname),
  'Only a local test database is permitted',
);
const databaseName = `hiosis_catalogue_${randomUUID().replaceAll('-', '')}`;
assert.match(databaseName, /^hiosis_catalogue_[a-f0-9]{32}$/);
const adminPool = new Pool({ connectionString: address.toString() });
address.pathname = `/${databaseName}`;
const pool = new Pool({ connectionString: address.toString(), max: 4 });
const db = drizzle(pool, { schema });
const origin = 'http://localhost:3400';
const children = [];
const logs = [];
let browser;
let created = false;
const hash = (value) => createHash('sha256').update(value).digest('hex');
function run(args, cwd, env) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => logs.push(chunk.toString()));
  children.push(child);
  return child;
}
async function ready(url) {
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {}
    if (children.some((c) => c.exitCode !== null))
      throw new Error('Verification server exited');
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Verification server startup deadline exceeded');
}
async function account(name, staff) {
  const [user] = await db
    .insert(schema.users)
    .values({
      displayName: name,
      email: `${randomUUID()}@example.test`,
      emailVerifiedAt: new Date(),
      profileCompletedAt: new Date(),
    })
    .returning();
  const [identity] = await db
    .insert(schema.authIdentities)
    .values({
      userId: user.id,
      turnkeyOrganisationId: randomUUID(),
      turnkeyUserId: randomUUID(),
    })
    .returning();
  const token = randomBytes(32).toString('base64url');
  const [session] = await db
    .insert(schema.authSessions)
    .values({
      userId: user.id,
      identityId: identity.id,
      tokenHash: hash(token),
      providerSessionHash: hash(randomUUID()),
      publicKey: `02${'a'.repeat(64)}`,
      staffVerifiedUntil: staff ? new Date(Date.now() + 300000) : null,
      expiresAt: new Date(Date.now() + 900000),
    })
    .returning();
  if (staff)
    await db
      .insert(schema.permissionGrants)
      .values(
        ['admin:access', 'titles:manage', 'profiles:confirm'].map(
          (capability) => ({
            userId: user.id,
            grantedBy: user.id,
            platformScope: true,
            capability,
          }),
        ),
      );
  return { token, session, user };
}
try {
  await adminPool.query(`create database "${databaseName}"`);
  created = true;
  await migrate(db, { migrationsFolder: `${apiDir}dist/lib/db/migrations` });
  const staff = await account('Catalogue reviewer', true);
  const player = await account('Browser player', false);
  run([`${apiDir}dist/src/main.js`], apiDir, {
    NODE_ENV: 'test',
    PORT: '3401',
    WEB_ORIGIN: origin,
    DATABASE_URL: address.toString(),
    STORAGE_DRIVER: 'local',
    TURNKEY_ORGANIZATION_ID: '',
    TURNKEY_API_PUBLIC_KEY: '',
    TURNKEY_API_PRIVATE_KEY: '',
  });
  await ready('http://127.0.0.1:3401/api/v1/health/ready');
  run(
    [
      webRequire.resolve('next/dist/bin/next'),
      'start',
      '--hostname',
      '127.0.0.1',
      '--port',
      '3400',
    ],
    webDir,
    {
      NODE_ENV: 'production',
      WEB_ORIGIN: origin,
      API_BASE_URL: 'http://127.0.0.1:3401/api/v1',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  );
  await ready(`${origin}/games`);
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ??
      (process.platform === 'win32' && existsSync(chrome) ? chrome : undefined),
  });
  const staffContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const playerContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const publicContext = await browser.newContext();
  for (const [context, token] of [
    [staffContext, staff.token],
    [playerContext, player.token],
  ])
    await context.addCookies([
      {
        name: 'immortalz_session',
        value: token,
        url: origin,
        httpOnly: true,
        secure: true,
        sameSite: 'Strict',
      },
    ]);
  const staffPage = await staffContext.newPage();
  const playerPage = await playerContext.newPage();
  const publicPage = await publicContext.newPage();
  const errors = [];
  for (const page of [staffPage, playerPage, publicPage])
    page.on('pageerror', (e) => errors.push(e.message));
  await staffPage.goto(`${origin}/admin/games`);
  await staffPage
    .getByLabel('Title name', { exact: true })
    .fill('Browser Arena');
  await staffPage.getByLabel('Slug', { exact: true }).fill('browser-arena');
  for (const [label, value] of [
    ['Minimum roster', '3'],
    ['Maximum roster', '4'],
    ['Match lineup', '3'],
    ['Required active members', '3'],
    ['Substitute limit', '1'],
  ])
    await staffPage.getByLabel(label, { exact: true }).fill(value);
  await staffPage
    .getByLabel('Reason', { exact: true })
    .fill('Review launch title configuration');
  await staffPage
    .getByRole('button', { name: 'Save title', exact: true })
    .click();
  await staffPage.getByText('Draft saved.', { exact: true }).waitFor();
  await publicPage.goto(`${origin}/games`);
  await publicPage
    .getByText('No titles published yet.', { exact: true })
    .waitFor();
  await staffPage
    .getByLabel('Publication', { exact: true })
    .selectOption('published');
  await staffPage
    .getByLabel('Reason', { exact: true })
    .fill('Publish reviewed launch configuration');
  await staffPage
    .getByRole('button', { name: 'Save title', exact: true })
    .click();
  await staffPage.getByText('Title published.', { exact: true }).waitFor();
  await publicPage.reload();
  await publicPage
    .getByRole('heading', { name: 'Browser Arena', exact: true })
    .waitFor();
  assert.equal(
    (
      await publicContext.request.get(`${origin}/api/catalogue/profiles/mine`)
    ).status(),
    401,
  );
  await playerPage.goto(`${origin}/games`);
  await playerPage
    .getByRole('button', { name: 'Add to my games', exact: true })
    .click();
  await playerPage
    .getByLabel('Game handle', { exact: true })
    .fill('BrowserPlayer');
  await playerPage
    .getByRole('button', { name: 'Submit handle', exact: true })
    .click();
  await playerPage
    .getByText('Handle sent for staff review.', { exact: true })
    .waitFor();
  await staffPage.goto(`${origin}/admin/profiles`);
  await staffPage
    .getByLabel('Review scope', { exact: true })
    .selectOption('platform');
  await staffPage.getByText('BrowserPlayer', { exact: true }).waitFor();
  await staffPage
    .getByLabel('Review reason', { exact: true })
    .fill('Confirmed during staff roster review');
  await staffPage
    .getByRole('button', { name: 'Save review', exact: true })
    .click();
  await staffPage
    .getByText('No handles awaiting review.', { exact: true })
    .waitFor();
  await playerPage.reload();
  const profileId = await playerPage
    .getByLabel('Your profiles', { exact: true })
    .locator('option')
    .last()
    .getAttribute('value');
  await playerPage
    .getByLabel('Your profiles', { exact: true })
    .selectOption(profileId);
  const profile = playerPage.getByRole('region', {
    name: 'Selected title profile',
  });
  await profile
    .locator('.status-pill')
    .filter({ hasText: 'confirmed' })
    .waitFor();
  await playerPage.getByRole('button',{name:'Submit handle',exact:true}).click();await playerPage.getByText('Handle unchanged. Confirmation kept.',{exact:true}).waitFor();
  await playerPage
    .getByLabel('Game handle', { exact: true })
    .fill('UpdatedPlayer');
  await playerPage
    .getByRole('button', { name: 'Submit handle', exact: true })
    .click();
  await profile
    .locator('.status-pill')
    .filter({ hasText: 'pending' })
    .waitFor();
  await staffPage
    .getByRole('button', { name: 'Refresh queue', exact: true })
    .click();
  await staffPage.getByText('UpdatedPlayer', { exact: true }).waitFor();
  await staffPage
    .getByLabel('Decision for UpdatedPlayer', { exact: true })
    .selectOption('reject');
  await staffPage
    .getByLabel('Review reason', { exact: true })
    .fill('Please correct the entered handle');
  await staffPage
    .getByRole('button', { name: 'Save review', exact: true })
    .click();
  await staffPage
    .getByText('No handles awaiting review.', { exact: true })
    .waitFor();
  await playerPage.reload();
  await playerPage
    .getByLabel('Your profiles', { exact: true })
    .selectOption(profileId);
  await profile
    .locator('.status-pill')
    .filter({ hasText: 'rejected' })
    .waitFor();
  await profile.getByText('Correction',{exact:true}).waitFor();
  await profile
    .locator('summary')
    .filter({ hasText: 'Handle history' })
    .click();
  await profile.getByText(/Please correct the entered handle/).waitFor();
  assert.equal(
    (
      await playerContext.request.post(`${origin}/api/catalogue/review/queue`, {
        headers: { Origin: origin },
        data: { offset: 0 },
      })
    ).status(),
    403,
  );
  assert.equal(
    (
      await playerContext.request.post(
        `${origin}/api/catalogue/profiles/handle`,
        { headers: { Origin: 'https://untrusted.example' }, data: {} },
      )
    ).status(),
    403,
  );
  assert.equal(
    (
      await playerContext.request.post(`${origin}/api/catalogue/unknown`, {
        headers: { Origin: origin },
        data: {},
      })
    ).status(),
    404,
  );
  assert.equal(
    (
      await playerContext.request.post(
        `${origin}/api/catalogue/profiles/handle`,
        { headers: { Origin: origin }, data: { padding: 'x'.repeat(25000) } },
      )
    ).status(),
    413,
  );
  await mkdir(`${root}.local/verification`, { recursive: true });
  await playerPage.screenshot({
    path: `${root}.local/verification/player-games-desktop.png`,
    fullPage: true,
  });
  for (const width of [320, 390, 768, 1440]) {
    await playerPage.setViewportSize({ width, height: 1000 });
    assert.ok(
      await playerPage.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `Player profile overflow at ${width}`,
    );
    await staffPage.setViewportSize({ width, height: 1000 });
    for (const route of ['/admin/games', '/admin/profiles']) {
      await staffPage.goto(`${origin}${route}`);
      await staffPage.getByRole('heading', { level: 1 }).waitFor();
      assert.ok(
        await staffPage.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${route} overflow at ${width}`,
      );
    }
  }
  await playerPage.setViewportSize({ width: 390, height: 844 });
  await playerPage.screenshot({
    path: `${root}.local/verification/player-games-mobile.png`,
    fullPage: true,
  });
  await staffPage.goto(`${origin}/admin/games`);
  await staffPage
    .getByRole('button', { name: /Browser Arena published/ })
    .click();
  await staffPage
    .getByLabel('Archiving reason', { exact: true })
    .fill('Retire this title and retain history');
  await staffPage
    .getByRole('button', { name: 'Archive title', exact: true })
    .click();
  await staffPage
    .getByText('Title archived. Player history is preserved.', { exact: true })
    .waitFor();
  await playerPage.reload();
  await playerPage
    .getByLabel('Your profiles', { exact: true })
    .selectOption(profileId);
  await playerPage
    .getByText('This title is archived. Your history is preserved.', {
      exact: true,
    })
    .waitFor();
  assert.equal(
    await playerPage.getByRole('button', { name: 'Submit handle' }).count(),
    0,
  );
  await db
    .update(schema.authSessions)
    .set({ revokedAt: new Date() })
    .where(eq(schema.authSessions.id, player.session.id));
  await playerPage.reload();
  await playerPage
    .getByText('No titles published yet.', { exact: true })
    .waitFor();
  assert.equal(
    await playerPage
      .getByRole('region', { name: 'Selected title profile' })
      .count(),
    0,
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS: real Next/Nest/PostgreSQL title draft/publish/archive, player selection/handle edits, independent staff confirm/reject, history, authority/origin/body/route denials, revoked session and responsive layouts. Isolated test sessions; no live Turnkey acceptance.',
  );
} catch (error) {
  console.error(logs.join('').slice(-4000));
  throw error;
} finally {
  if (browser) await browser.close();
  for (const child of children)
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  await pool.end();
  if (created) await adminPool.query(`drop database "${databaseName}"`);
  await adminPool.end();
}
