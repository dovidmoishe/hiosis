import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright-core';

// Isolated browser/BFF contract test. This loopback-only fixture is not a login
// bypass in the application and does not establish real Turnkey acceptance.
const root = fileURLToPath(new URL('../', import.meta.url));
const webDir = fileURLToPath(new URL('../apps/web/', import.meta.url));
const requireWeb = createRequire(new URL('../apps/web/package.json', import.meta.url));
const origin = 'http://localhost:3200';
let sessionPublicKey;
const token = 't'.repeat(43);
let reviewRequired = false;
let enabled = false;
let signedOut = false;
let profileName = 'Immortalz player';
let walletReady = false;
let sessionExpiry = new Date(Date.now() + 900_000).toISOString();
const fixture = createServer(async (req, res) => {
  const path = req.url.replace('/api/v1/auth/', '');
  const reply = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (path === 'config') return reply({ enabled, rpId: 'localhost', network: 'devnet', sessionSeconds: 900 });
  if (path === 'otp/start') { let raw = ''; for await (const chunk of req) raw += chunk; sessionPublicKey = JSON.parse(raw).publicKey; return reply({ challengeId: '00000000-0000-4000-8000-000000000001', otpEncryptionTargetBundle: 'fixture-target-only', expiresAt: new Date(Date.now() + 300_000).toISOString() }); }
  if (path === 'otp/finish') { if(reviewRequired)return reply({reviewRequired:true,recoveryRequestId:'00000000-0000-4000-8000-000000000099'}); signedOut = false; return reply({ token, expiresAt: sessionExpiry, providerSession: 'fixture-provider-jwt' }); }
  if (req.headers.authorization !== `Bearer ${token}` || signedOut) return reply({ error: { message: 'Sign in to continue' } }, 401);
  if (path === 'me') return reply({
    user: { id: '00000000-0000-4000-8000-000000000002', displayName: profileName, email: 'player@example.com', emailVerified: true, profileComplete: profileName !== 'Immortalz player' },
    session: { expiresAt: sessionExpiry, publicKey: sessionPublicKey }, identity: { organisationId: 'fixture', userId: 'fixture' },
    wallet: { state: walletReady ? 'ready' : 'pending', error: null, accounts: walletReady ? [{ address: 'So11111111111111111111111111111111111111112', network: 'devnet' }] : [] }, passkeys: [], network: 'devnet',
  });
  if (path === 'profile') { let raw = ''; for await (const chunk of req) raw += chunk; profileName = JSON.parse(raw).displayName; return reply({ saved: true }); }
  if (path === 'wallet/refresh') { walletReady = true; return reply({ state: 'ready' }); }
  if (path === 'logout' || path === 'logout-all') { signedOut = true; return reply({ signedOut: true }); }
  reply({ error: { message: 'Not found' } }, 404);
});
let child, browser;
const logs = [];
try {
  await new Promise(resolve => fixture.listen(3201, '127.0.0.1', resolve));
  child = spawn(process.execPath, [requireWeb.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', '3200'], { cwd: webDir, env: { ...process.env, NODE_ENV: 'production', WEB_ORIGIN: origin, API_BASE_URL: 'http://127.0.0.1:3201/api/v1', NEXT_TELEMETRY_DISABLED: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => logs.push(chunk.toString()));
  let ready = false;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${origin}/api/auth/config`)).ok) { ready = true; break; } } catch {} if (child.exitCode !== null) break; await new Promise(resolve => setTimeout(resolve, 300)); }
  assert.ok(ready, 'Auth verification server did not start');
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ?? (process.platform === 'win32' && existsSync(chrome) ? chrome : undefined) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${origin}/sign-in`);
  await page.getByText('Sign-in opens soon.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Continue with email/ }).isDisabled(), true);
  const csrf = await context.request.post(`${origin}/api/auth/otp/finish`, { headers: { Origin: 'https://untrusted.example' }, data: {} }); assert.equal(csrf.status(), 403);
  const arbitrary = await context.request.post(`${origin}/api/auth/createWallet`, { headers: { Origin: origin }, data: {} }); assert.equal(arbitrary.status(), 404);
  const oversized = await context.request.post(`${origin}/api/auth/otp/finish`, { headers: { Origin: origin }, data: { padding: 'x'.repeat(49_000) } }); assert.equal(oversized.status(), 413);
  enabled = true;
  await page.reload(); await page.getByRole('button', { name: /Continue with email/ }).waitFor();
  await mkdir(`${root}.local/verification`, { recursive: true });
  await page.screenshot({ path: `${root}.local/verification/auth-desktop-red.png`, fullPage: true });
  await page.getByLabel('Email address', { exact: true }).fill('player@example.com');
  await page.getByRole('button', { name: /Continue with email/ }).click();
  await page.getByRole('heading', { name: 'Check your inbox.' }).waitFor();
  assert.equal(await page.getByLabel('Email verification code').evaluate(el => document.activeElement === el), true);
  await page.getByLabel('Email verification code').fill('12ab34'); assert.equal(await page.getByLabel('Email verification code').inputValue(), '1234');
  assert.equal(await page.getByRole('button', { name: /Verify and continue/ }).isDisabled(), true);
  await page.getByRole('button', { name: 'Change email' }).click(); await page.getByLabel('Email address', { exact: true }).waitFor();
  await page.goto(`${origin}/recover`); await page.getByLabel('Account email').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mkdir(`${root}.local/verification`, { recursive: true });
  await page.screenshot({ path: `${root}.local/verification/auth-mobile.png`, fullPage: true });
  // Exercise the actual BFF's response/cookie boundary against the isolated upstream fixture.
  reviewRequired=true;
  const held=await context.request.post(`${origin}/api/auth/otp/finish`,{headers:{Origin:origin},data:{fixture:'held-recovery'}});assert.equal(held.status(),200);assert.equal((await held.json()).reviewRequired,true);assert.ok(!(await context.cookies()).some(c=>c.name==='immortalz_session'));
  reviewRequired=false;
  const timed = await context.request.post(`${origin}/api/auth/otp/finish`, { headers: { Origin: origin }, data: { fixture: 'timed-session' } });
  assert.equal(timed.status(), 200);
  const timedCookie = (await context.cookies()).find(c => c.name === 'immortalz_session');
  assert.equal(Math.floor(timedCookie.expires), Math.floor(Date.parse(sessionExpiry) / 1000));
  sessionExpiry = null;
  const finish = await context.request.post(`${origin}/api/auth/otp/finish`, { headers: { Origin: origin }, data: { fixture: 'browser-contract' } });
  assert.equal(finish.status(), 200); assert.ok(!JSON.stringify(await finish.json()).includes(token));
  const cookie = (await context.cookies()).find(c => c.name === 'immortalz_session');
  assert.ok(cookie.expires > Date.now() / 1000 + 300 * 86400);
  assert.equal(cookie.httpOnly, true); assert.equal(cookie.secure, true); assert.equal(cookie.sameSite, 'Strict');
  assert.ok(!(await page.evaluate(() => document.cookie)).includes(token));
  await page.goto(`${origin}/sign-in?next=/notifications`);
  await page.waitForURL(`${origin}/notifications`);
  const teamPath = '/teams/00000000-0000-4000-8000-000000000123';
  await page.goto(`${origin}/sign-in?next=${encodeURIComponent(teamPath)}`);
  await page.waitForURL(origin + teamPath);
  await page.goto(`${origin}/sign-in?next=https://example.invalid`); await page.waitForURL(`${origin}/dashboard`); await page.getByRole('heading', { name: 'Your account.' }).waitFor();
  await page.clock.install();
  await page.clock.fastForward(16 * 60_000);
  await page.getByRole('heading', { name: 'Your account.' }).waitFor();
  await page.getByLabel('Display name').fill('Competitive Player'); await page.getByRole('button', { name: /Save profile/ }).click();
  await page.getByText('Your player profile is saved.', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Display name').inputValue(), 'Competitive Player');
  await page.getByRole('button', { name: 'Refresh wallet status' }).click(); await page.getByText('Wallet details', { exact: true }).waitFor();
  assert.equal(await page.getByText('So11111111111111111111111111111111111111112', { exact: true }).isVisible(), false);
  await page.getByText('Wallet details', { exact: true }).focus(); await page.keyboard.press('Enter');
  await page.getByText('So11111111111111111111111111111111111111112', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Add a passkey/ }).isVisible(), false);
  await page.getByText('Security & account details', { exact: true }).focus(); await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /Add a passkey/ }).waitFor();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
  let enrollment;
  await page.route('https://api.turnkey.com/**', async route => {
    const body = route.request().postDataJSON();
    enrollment = body.parameters.authenticators[0];
    await route.fulfill({ json: { activity: { status: 'ACTIVITY_STATUS_COMPLETED', result: { createAuthenticatorsResult: { authenticatorIds: ['fixture'] } } } } });
  });
  await page.getByRole('button', { name: /Add a passkey/ }).click();
  await page.getByText('Passkey linked to your existing account.').waitFor();
  const clientData = JSON.parse(Buffer.from(enrollment.attestation.clientDataJson, 'base64url'));
  assert.equal(enrollment.challenge, clientData.challenge);
  assert.equal(clientData.origin, origin);
  await page.getByText('Wallet details', { exact: true }).click();
  await page.getByText('Security & account details', { exact: true }).click();
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Account layout overflows at ${width}px`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: `${root}.local/verification/account-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.screenshot({ path: `${root}.local/verification/account-desktop.png`, fullPage: true });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByText('You’re signed out.', { exact: true }).waitFor();
  assert.ok(!(await context.cookies()).some(c => c.name === 'immortalz_session'));
  const denied = await context.request.get(`${origin}/api/auth/me`); assert.equal(denied.status(), 401);
  assert.deepEqual(errors, []);
  console.log('PASS: custom auth states/code entry/recovery/mobile, real BFF origin/allowlist/body limits, HttpOnly Secure cookie/token isolation, account profile/wallet states and logout. Upstream fixture only; no live Turnkey acceptance claimed.');
} catch (error) { console.error(logs.join('').slice(-3500)); throw error; }
finally {
  if (browser) await browser.close();
  if (child && child.exitCode === null) { const exited = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGTERM'); await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]); if (child.exitCode === null) child.kill('SIGKILL'); }
  await new Promise(resolve => fixture.close(resolve));
}
