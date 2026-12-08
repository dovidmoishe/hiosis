import { StorageService } from '../src/infrastructure/storage.service';
import { LifecycleService } from '../src/lifecycle/lifecycle.service';
import {
  NotificationsService,
  EmailGateway,
} from '../src/notifications/notifications.service';
import { LivekitGateway } from '../src/broadcast/livekit.gateway';
import { BroadcastService } from '../src/broadcast/broadcast.service';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';
import { CompetitionsService } from '../src/competitions/competitions.service';
import { ResultsService } from '../src/results/results.service';
import { signingKey } from '../src/results/game-source';
import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { after, before, test } from 'node:test';
import {
  createPublicKey,
  createHash,
  createHmac,
  ECDH,
  generateKeyPairSync,
  randomUUID,
  sign,
  verify,
} from 'node:crypto';
import { Test } from '@nestjs/testing';
import { UnauthorizedException, type INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { and, eq, sql } from 'drizzle-orm';
import { StaffService } from '../src/admin/staff.service';
import { AdminService } from '../src/admin/admin.service';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { Request } from 'express';
import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/common/http';
import { DatabaseService } from '../lib/db/database.service';
import { migrationsFolder } from '../lib/db/paths';
import * as schema from '../lib/db/schema';
import { AuthService, hash } from '../src/auth/auth.service';
import { AccessService } from '../src/access/access.service';
import {
  EligibilityService,
  REQUIREMENTS,
} from '../src/eligibility/eligibility.service';
import { appConfig } from '../lib/config';
import {
  TurnkeyGateway,
  type ClientSignature,
  SOLANA_ACCOUNT,
} from '../src/auth/turnkey.gateway';

class BroadcastFixture extends LivekitGateway {
  ready = true;
  failStop = false;
  stopped: string[] = [];
  override async prepare() {
    return Promise.resolve();
  }
  override async publisherReady() {
    return Promise.resolve(this.ready);
  }
  override async stop(room: string) {
    if (this.failStop) throw new Error('Simulated provider outage');
    this.stopped.push(room);
    return Promise.resolve();
  }
}
const broadcastProvider = new BroadcastFixture();
class EmailFixture extends EmailGateway {
  enabled = true;
  fail = false;
  sent: string[] = [];
  override configured() {
    return this.enabled;
  }
  override async send(i: {
    to: string;
    key: string;
    type: string;
    origin: string;
  }) {
    if (this.fail) throw new Error('MAIL_HTTP_503');
    this.sent.push(i.key);
    return Promise.resolve(randomUUID());
  }
}
const emailProvider = new EmailFixture();
// The database, Nest controllers, DTOs, session guards and key-possession proofs
// are real. Turnkey and LiveKit room-control network calls are replaced here;
// LiveKit token signing and webhook signature/body-hash verification stay real.
// Nothing here is imported by the production application.
class ProviderFixture {
  config = {
    enabled: true,
    organisationId: randomUUID(),
    rpId: 'localhost',
    sessionSeconds: 900,
    network: 'devnet',
  };
  orgs = new Map<
    string,
    {
      id: string;
      userId: string;
      email: string;
      name: string;
      walletId: string;
    }
  >();
  attempts = new Map<string, string>();
  verificationTokens = new Map<
    string,
    {
      contact: string;
      public_key: string;
      organization_id: string;
      id: string;
      verification_type: string;
      exp: string;
    }
  >();
  sessions = new Map<
    string,
    {
      userId: string;
      organisationId: string;
      publicKey: string;
      expiresAt: Date;
    }
  >();
  authenticators = new Map<
    string,
    {
      credentialId: string;
      authenticatorId: string;
      authenticatorName: string;
      credential: { publicKey: string; type: string };
    }[]
  >();
  creates = 0;
  createCalls = 0;
  failCreation: 'before' | 'after' | null = null;
  offline = false;
  missingWallet = false;
  init(email: string) {
    const otpId = randomUUID();
    this.attempts.set(otpId, email);
    return {
      otpId,
      otpEncryptionTargetBundle: 'provider-fixture-encryption-target',
    };
  }
  verify(otpId: string, encryptedBundle: string) {
    const email = this.attempts.get(otpId);
    if (!email || encryptedBundle === 'x'.repeat(32))
      throw new Error('Private provider error must not leak');
    const publicKey = encryptedBundle.slice(0, 66);
    const token = `fixture-verification-${randomUUID()}`;
    this.verificationTokens.set(token, {
      contact: email,
      public_key: publicKey,
      organization_id: this.config.organisationId,
      id: randomUUID(),
      verification_type: 'email-fixture',
      exp: String(Date.now() + 300_000),
    });
    return { verificationToken: token };
  }
  verificationClaims(token: string) {
    const claims = this.verificationTokens.get(token);
    if (!claims) throw new Error('Invalid fixture token');
    return claims;
  }
  organisations(email: string) {
    return [...this.orgs.values()]
      .filter((o) => o.email === email)
      .map((o) => o.id);
  }
  namedOrganisations(name: string) {
    return [...this.orgs.values()]
      .filter((o) => o.name === name)
      .map((o) => o.id);
  }
  passkeyOrganisations() {
    return [...this.orgs.values()].map((o) => o.id);
  }
  create(
    email: string,
    name: string,
    token: string,
    signature: ClientSignature,
  ) {
    this.createCalls++;
    if (this.failCreation === 'before')
      throw new Error('Ambiguous remote failure');
    this.checkSignature(token, signature);
    const org = {
      id: randomUUID(),
      userId: randomUUID(),
      walletId: randomUUID(),
      email,
      name,
    };
    this.orgs.set(org.id, org);
    this.creates++;
    if (this.failCreation === 'after')
      throw new Error('Remote success but response lost');
    return { subOrganizationId: org.id };
  }
  login(
    organisationId: string,
    token: string,
    publicKey: string,
    signature: ClientSignature,
  ) {
    this.checkSignature(token, signature);
    const org = this.orgs.get(organisationId)!;
    assert.equal(org.email, this.verificationTokens.get(token)!.contact);
    const session = this.issue(org.id, org.userId, publicKey);
    return { session };
  }
  issue(organisationId: string, userId: string, publicKey: string) {
    const session = `fixture-provider-session-${randomUUID()}`;
    this.sessions.set(session, {
      organisationId,
      userId,
      publicKey,
      expiresAt: new Date(Date.now() + 900_000),
    });
    return session;
  }
  sessionClaims(token: string) {
    const claims = this.sessions.get(token);
    if (!claims) throw new UnauthorizedException('Invalid fixture session');
    return claims;
  }
  user(organisationId: string, userId: string) {
    const org = this.orgs.get(organisationId)!;
    assert.equal(userId, org.userId);
    return {
      userId,
      userEmail: org.email,
      authenticators: this.authenticators.get(userId) ?? [],
      apiKeys: [...this.sessions.values()]
        .filter((s) => s.organisationId === organisationId)
        .map((s) => ({ credential: { publicKey: s.publicKey } })),
    };
  }
  identityWallet(organisationId: string) {
    if (this.offline) throw new Error('Provider secret diagnostic');
    if (this.missingWallet) return null;
    const org = this.orgs.get(organisationId)!;
    return {
      walletId: org.walletId,
      address: 'So11111111111111111111111111111111111111112',
      path: SOLANA_ACCOUNT.path,
    };
  }
  private checkSignature(token: string, signature: ClientSignature) {
    assert.equal(
      signature.publicKey,
      this.verificationTokens.get(token)!.public_key,
    );
    const point = ECDH.convertKey(
      Buffer.from(signature.publicKey, 'hex'),
      'prime256v1',
      undefined,
      undefined,
      'uncompressed',
    ) as Buffer;
    const key = createPublicKey({
      key: Buffer.concat([
        Buffer.from(
          '3059301306072a8648ce3d020106082a8648ce3d030107034200',
          'hex',
        ),
        point,
      ]),
      type: 'spki',
      format: 'der',
    });
    assert.ok(
      verify(
        'sha256',
        Buffer.from(signature.message),
        key,
        Buffer.from(signature.signature, 'hex'),
      ),
    );
  }
}
type ResponseBody = {
  challengeId: string;
  verificationToken: string;
  token: string;
  userId: string;
  user: {
    id: string;
    emailVerified: boolean;
    displayName: string;
    profileComplete: boolean;
  };
  wallet: { state: string; accounts: { address: string }[] };
};
function responseBody(response: { body: unknown }): ResponseBody {
  return response.body as ResponseBody;
}
function browserKey() {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = pair.publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x!, 'base64url'),
    Buffer.from(jwk.y!, 'base64url'),
  ]);
  const publicKey = (
    ECDH.convertKey(
      point,
      'prime256v1',
      undefined,
      undefined,
      'compressed',
    ) as Buffer
  ).toString('hex');
  const signed = (message: string) =>
    sign('sha256', Buffer.from(message), pair.privateKey).toString('hex');
  return { publicKey, signed };
}
let app: INestApplication<App>;
let pool: Pool;
let operatorPool: Pool;
let testDatabaseCreated = false;
const testDatabaseName = `hiosis_auth_${randomUUID().replaceAll('-', '')}`;
let auth: AuthService;
let database: DatabaseService;
const provider = new ProviderFixture();
before(async () => {
  const address = new URL(process.env.DATABASE_URL ?? '');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname));
  assert.notEqual(process.env.NODE_ENV, 'production');
  process.env.NODE_ENV = 'test';
  process.env.LIVEKIT_URL = 'ws://localhost:7880';
  process.env.LIVEKIT_API_KEY = 'test-api-key';
  process.env.LIVEKIT_API_SECRET =
    'test-secret-for-local-signatures-only-000000';
  process.env.STORAGE_DRIVER = 'local';
  assert.match(testDatabaseName, /^hiosis_auth_[a-f0-9]{32}$/);
  operatorPool = new Pool({ connectionString: address.toString() });
  await operatorPool.query(`create database "${testDatabaseName}"`);
  testDatabaseCreated = true;
  address.pathname = `/${testDatabaseName}`;
  process.env.DATABASE_URL = address.toString();
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(drizzle(pool), { migrationsFolder });
  const fixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailGateway)
    .useValue(emailProvider)
    .overrideProvider(TurnkeyGateway)
    .useValue(provider)
    .overrideProvider(LivekitGateway)
    .useValue(broadcastProvider)
    .compile();
  app = fixture.createNestApplication({ rawBody: true });
  // Isolate this suite's simulated client quota from earlier runs in the same
  // development database. This middleware exists only in the test application.
  const testClientIp = `auth-test:${randomUUID()}`;
  app.use((req: Request, _res: unknown, next: () => void) => {
    Object.defineProperty(req, 'ip', { value: testClientIp });
    next();
  });
  configureHttp(app);
  await app.init();
  auth = app.get(AuthService);
  database = app.get(DatabaseService);
});
after(async () => {
  if (app) await app.close();
  if (pool) await pool.end();
  if (testDatabaseCreated)
    await operatorPool.query(`drop database "${testDatabaseName}"`);
  if (operatorPool) await operatorPool.end();
});

async function verified(
  email = `${randomUUID()}@example.com`,
  key = browserKey(),
  recovery = false,
  startIp?: string,
) {
  const started = startIp
    ? {
        body: await auth.start(
          email,
          key.publicKey,
          recovery ? 'recovery' : 'login',
          startIp,
        ),
      }
    : await request(app.getHttpServer())
        .post('/api/v1/auth/otp/start')
        .send({
          email,
          publicKey: key.publicKey,
          purpose: recovery ? 'recovery' : 'login',
        })
        .expect(200);
  const result = await request(app.getHttpServer())
    .post('/api/v1/auth/otp/verify')
    .send({
      challengeId: responseBody(started).challengeId,
      encryptedOtpBundle: `${key.publicKey}encrypted-fixture`,
    })
    .expect(200);
  const signature: ClientSignature = {
    publicKey: key.publicKey,
    scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256',
    message: 'fixture-signature-message',
    signature: key.signed('fixture-signature-message'),
  };
  const finish = () =>
    request(app.getHttpServer())
      .post('/api/v1/auth/otp/finish')
      .send({
        challengeId: responseBody(started).challengeId,
        verificationToken: responseBody(result).verificationToken,
        loginSignature: signature,
        signupSignature: signature,
      });
  return { email, key, started, result, finish, signature };
}
async function account(startIp?: string) {
  const flow = await verified(undefined, undefined, false, startIp);
  const result = await flow.finish().expect(200);
  return {
    ...flow,
    ...(result.body as {
      token: string;
      expiresAt: string | null;
      userId: string;
      providerSession: string;
    }),
  };
}

void test('verified onboarding creates one identity, hashes sessions and provisions only a Solana reference', async () => {
  const first = await account();
  const me = await request(app.getHttpServer())
    .get('/api/v1/auth/me')
    .auth(first.token, { type: 'bearer' })
    .expect(200);
  assert.equal(responseBody(me).user.id, first.userId);
  assert.equal(responseBody(me).user.emailVerified, true);
  assert.equal(responseBody(me).wallet.state, 'ready');
  assert.equal(
    responseBody(me).wallet.accounts[0].address,
    'So11111111111111111111111111111111111111112',
  );
  const [session] = await database.db
    .select()
    .from(schema.authSessions)
    .where(eq(schema.authSessions.userId, first.userId));
  assert.equal(session.tokenHash, hash(first.token));
  assert.notEqual(session.tokenHash, first.token);
  assert.equal(session.providerSessionHash, hash(first.providerSession));
  await first.finish().expect(401);
  const second = await verified(first.email, first.key);
  const result = await second.finish().expect(200);
  assert.equal(responseBody(result).userId, first.userId);
  assert.equal(
    (
      await database.db
        .select()
        .from(schema.wallets)
        .where(eq(schema.wallets.userId, first.userId))
    ).length,
    1,
  );
  await request(app.getHttpServer())
    .get('/api/v1/operations/jobs')
    .auth(first.token, { type: 'bearer' })
    .expect(403);
});

void test('concurrent verified signups preserve one provider organisation and one application identity', async () => {
  const email = `${randomUUID()}@example.com`;
  const key = browserKey();
  const before = provider.creates;
  const a = await verified(email, key);
  const b = await verified(email, key);
  const [x, y] = await Promise.all([a.finish(), b.finish()]);
  assert.ok([200, 409].includes(x.status));
  assert.ok([200, 409].includes(y.status));
  const doneX = x.status === 409 ? await a.finish().expect(200) : x;
  const doneY = y.status === 409 ? await b.finish().expect(200) : y;
  assert.equal(responseBody(doneX).userId, responseBody(doneY).userId);
  assert.equal(provider.creates, before + 1);
});

void test('three invalid code attempts exhaust the challenge and do not leak provider errors', async () => {
  const start = await request(app.getHttpServer())
    .post('/api/v1/auth/otp/start')
    .send({
      email: `${randomUUID()}@example.com`,
      publicKey: browserKey().publicKey,
      purpose: 'login',
    })
    .expect(200);
  for (let i = 0; i < 3; i++) {
    const failure = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/verify')
      .send({
        challengeId: responseBody(start).challengeId,
        encryptedOtpBundle: 'x'.repeat(32),
      })
      .expect(400);
    assert.ok(!JSON.stringify(failure.body).includes('Private provider'));
  }
  await request(app.getHttpServer())
    .post('/api/v1/auth/otp/verify')
    .send({
      challengeId: responseBody(start).challengeId,
      encryptedOtpBundle: 'x'.repeat(32),
    })
    .expect(401);
});

void test('code resend limits survive separate requests and server instances', async () => {
  const email = `${randomUUID()}@example.com`;
  for (let n = 0; n < 3; n++)
    await auth.start(
      email,
      browserKey().publicKey,
      'login',
      `resend-${randomUUID()}`,
    );
  await assert.rejects(
    auth.start(email, browserKey().publicKey, 'login', randomUUID()),
    /Too many attempts/,
  );
});

void test('an ambiguous remote creation cannot be retried into a duplicate organisation', async () => {
  const flow = await verified();
  const before = provider.createCalls;
  provider.failCreation = 'before';
  await flow.finish().expect(503);
  provider.failCreation = null;
  await flow.finish().expect(409);
  assert.equal(provider.createCalls, before + 1);
});

void test('a lost successful creation response reconciles to the original remote wallet', async () => {
  const flow = await verified();
  const before = provider.createCalls;
  provider.failCreation = 'after';
  await flow.finish().expect(503);
  provider.failCreation = null;
  const completed = await flow.finish().expect(200);
  assert.equal(provider.createCalls, before + 1);
  const me = await auth.me(responseBody(completed).token);
  assert.equal(me.wallet.state, 'ready');
});

void test('email recovery preserves identity/history and revokes all prior sessions', async () => {
  const first = await account();
  const recovery = await verified(first.email, browserKey(), true);
  const recovered = await recovery.finish().expect(200);
  assert.equal(responseBody(recovered).userId, first.userId);
  await request(app.getHttpServer())
    .get('/api/v1/auth/me')
    .auth(first.token, { type: 'bearer' })
    .expect(401);
  await request(app.getHttpServer())
    .post('/api/v1/auth/profile')
    .auth(responseBody(recovered).token, { type: 'bearer' })
    .send({ displayName: '  Player   One  ' })
    .expect(200);
  const me = await request(app.getHttpServer())
    .get('/api/v1/auth/me')
    .auth(responseBody(recovered).token, { type: 'bearer' })
    .expect(200);
  assert.equal(responseBody(me).user.displayName, 'Player One');
  assert.equal(responseBody(me).user.profileComplete, true);
});

void test('wallet outages and missing observations are recoverable without a second wallet creation', async () => {
  provider.offline = true;
  const first = await account();
  provider.offline = false;
  const creationCount = provider.creates;
  const pending = await request(app.getHttpServer())
    .get('/api/v1/auth/me')
    .auth(first.token, { type: 'bearer' })
    .expect(200);
  assert.equal(responseBody(pending).wallet.state, 'pending');
  provider.missingWallet = true;
  await auth.reconcileWallet(first.userId);
  provider.missingWallet = false;
  await Promise.all([
    auth.reconcileWallet(first.userId),
    auth.reconcileWallet(first.userId),
  ]);
  const ready = await auth.me(first.token);
  assert.equal(ready.wallet.state, 'ready');
  assert.equal(ready.wallet.accounts.length, 1);
  assert.equal(provider.creates, creationCount);
});

void test('session exchange proves key possession, consumes the nonce, and rejects replay after logout', async () => {
  const first = await account();
  const claims = provider.sessions.get(first.providerSession)!;
  const jwt = provider.issue(
    claims.organisationId,
    claims.userId,
    first.key.publicKey,
  );
  const nonce = await auth.challenge(first.key.publicKey, randomUUID());
  await assert.rejects(
    auth.exchange(jwt, nonce.challengeId, browserKey().signed(nonce.message)),
    /expired or is invalid/,
  );
  const session = await auth.exchange(
    jwt,
    nonce.challengeId,
    first.key.signed(nonce.message),
  );
  await auth.logout(session.token);
  await assert.rejects(
    auth.authenticate(session.token),
    /expired or is invalid/,
  );
  const secondNonce = await auth.challenge(first.key.publicKey, randomUUID());
  await assert.rejects(
    auth.exchange(
      jwt,
      secondNonce.challengeId,
      first.key.signed(secondNonce.message),
    ),
    /expired or is invalid/,
  );
});

void test('local player sign-in outlives provider access, requires fresh staff proof and remains revocable', async () => {
  const previousMode = process.env.NODE_ENV;
  const previousFlag = process.env.LOCAL_PERSISTENT_SIGN_IN;
  try {
    process.env.NODE_ENV = 'development';
    process.env.LOCAL_PERSISTENT_SIGN_IN = '1';
    const first = await account(randomUUID());
    assert.equal(first.expiresAt, null);
    const claims = provider.sessions.get(first.providerSession)!;
    assert.ok(claims.expiresAt.getTime() <= Date.now() + 900_000);
    claims.expiresAt = new Date(0);
    const { session } = await auth.authenticate(first.token);
    const actor = {
      userId: first.userId,
      sessionId: session.id,
      capabilities: new Set<string>(),
    };
    const access = app.get(AccessService);
    await access.session(actor, false);
    await assert.rejects(access.session(actor, true), /Verify your passkey/);
    assert.equal((await auth.me(first.token)).session.expiresAt, null);
    process.env.LOCAL_PERSISTENT_SIGN_IN = '0';
    await assert.rejects(
      auth.authenticate(first.token),
      /expired or is invalid/,
    );
    process.env.LOCAL_PERSISTENT_SIGN_IN = '1';
    process.env.NODE_ENV = 'production';
    await assert.rejects(
      auth.authenticate(first.token),
      /expired or is invalid/,
    );
    process.env.NODE_ENV = 'development';
    await auth.logout(first.token);
    await assert.rejects(
      auth.authenticate(first.token),
      /expired or is invalid/,
    );
  } finally {
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
    if (previousFlag === undefined) delete process.env.LOCAL_PERSISTENT_SIGN_IN;
    else process.env.LOCAL_PERSISTENT_SIGN_IN = previousFlag;
  }
});

void test('expired, disabled and identity-revoked accounts cannot use protected endpoints', async () => {
  const first = await account();
  await database.db
    .update(schema.authSessions)
    .set({ expiresAt: new Date(0) })
    .where(eq(schema.authSessions.tokenHash, hash(first.token)));
  await assert.rejects(auth.authenticate(first.token), /expired or is invalid/);
  const next = await verified(first.email, first.key);
  const second = await next.finish().expect(200);
  await database.db
    .update(schema.users)
    .set({ disabledAt: new Date() })
    .where(eq(schema.users.id, first.userId));
  await request(app.getHttpServer())
    .get('/api/v1/auth/me')
    .auth(responseBody(second).token, { type: 'bearer' })
    .expect(401);
  await database.db
    .update(schema.users)
    .set({ disabledAt: null })
    .where(eq(schema.users.id, first.userId));
  await database.db
    .update(schema.authIdentities)
    .set({ revokedAt: new Date() })
    .where(eq(schema.authIdentities.userId, first.userId));
  await assert.rejects(
    auth.authenticate(responseBody(second).token),
    /expired or is invalid/,
  );
});

void test('forged headers and unexpected fields never grant an identity or privileged access', async () => {
  await request(app.getHttpServer())
    .get('/api/v1/auth/me')
    .set('x-user-id', randomUUID())
    .expect(401);
  await request(app.getHttpServer())
    .post('/api/v1/auth/otp/start')
    .send({
      email: 'x@example.com',
      publicKey: browserKey().publicKey,
      purpose: 'login',
      role: 'admin',
    })
    .expect(400);
  await request(app.getHttpServer())
    .post('/api/v1/auth/session')
    .send({
      providerSession: 'not-a-signed-provider-session',
      challengeId: randomUUID(),
      signature: 'aa'.repeat(70),
    })
    .expect(401);
  assert.equal(SOLANA_ACCOUNT.curve, 'CURVE_ED25519');
  assert.equal(SOLANA_ACCOUNT.addressFormat, 'ADDRESS_FORMAT_SOLANA');
});

void test('privileged accounts cannot bypass two-person recovery review with an email code', async () => {
  const first = await account();
  await database.db.insert(schema.permissionGrants).values({
    userId: first.userId,
    capability: 'operations:read',
    platformScope: true,
    grantedBy: first.userId,
  });
  const recovery = await verified(first.email, browserKey(), true);
  const denied = await recovery.finish().expect(200);
  assert.equal(
    (denied.body as { reviewRequired: boolean }).reviewRequired,
    true,
  );
  assert.ok(!(denied.body as { token?: string }).token);
  await auth.authenticate(first.token);
});

void test('a signed session for an unlinked organisation cannot create an application identity', async () => {
  const key = browserKey();
  const token = provider.issue(randomUUID(), randomUUID(), key.publicKey);
  const nonce = await auth.challenge(key.publicKey, randomUUID());
  await assert.rejects(
    auth.exchange(token, nonce.challengeId, key.signed(nonce.message)),
    /expired or is invalid/,
  );
});

void test(
  'durable remote provisioning works with a one-connection pool without a nested-pool deadlock',
  { timeout: 8000 },
  async () => {
    const flow = await verified();
    const singlePool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 1,
      connectionTimeoutMillis: 2000,
    });
    const singleDatabase = {
      db: drizzle(singlePool, { schema }),
    } as DatabaseService;
    const service = new AuthService(
      singleDatabase,
      provider as unknown as TurnkeyGateway,
    );
    try {
      const created = await service.finish(
        responseBody(flow.started).challengeId,
        responseBody(flow.result).verificationToken,
        flow.signature,
        flow.signature,
      );
      assert.ok(!created.reviewRequired);
      if (created.reviewRequired) throw new Error('Unexpected recovery review');
      assert.ok(created.userId);
      assert.equal((await service.me(created.token)).wallet.state, 'ready');
    } finally {
      await singlePool.end();
    }
  },
);

// Staff tests use real WebAuthn signatures and the same HTTP/session/database path.
async function staffAccount(
  capabilities = ['admin:access'],
  coseEncoded = false,
) {
  // Distinct simulated clients keep unrelated staff scenarios out of the shared
  // signup-IP quota; production limits and the dedicated quota test stay intact.
  const member = await account(randomUUID());
  const [identity] = await database.db
    .select()
    .from(schema.authIdentities)
    .where(eq(schema.authIdentities.userId, member.userId));
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = key.publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x!, 'base64url'),
    y = Buffer.from(jwk.y!, 'base64url');
  const publicKey = coseEncoded
    ? Buffer.concat([
        Buffer.from('a5010203262001215820', 'hex'),
        x,
        Buffer.from('225820', 'hex'),
        y,
      ]).toString('base64url')
    : Buffer.concat([Buffer.from([4]), x, y]).toString('hex');
  const credentialId = Buffer.from(randomUUID()).toString('base64url');
  provider.authenticators.set(identity.turnkeyUserId, [
    {
      credentialId,
      authenticatorId: randomUUID(),
      authenticatorName: 'Staff test passkey',
      credential: { publicKey, type: 'CREDENTIAL_TYPE_WEBAUTHN_AUTHENTICATOR' },
    },
  ]);
  if (capabilities.length)
    await database.db.insert(schema.staffPasskeyCounters).values({
      userId: member.userId,
      credentialId,
      publicKeyHash: hash(publicKey),
      counter: 0,
    });
  if (capabilities.length)
    await database.db.insert(schema.permissionGrants).values(
      capabilities.map((capability) => ({
        userId: member.userId,
        grantedBy: member.userId,
        platformScope: true,
        capability,
      })),
    );
  const get = (path: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/admin/${path}`)
      .set('Authorization', `Bearer ${member.token}`);
  const options = async () => {
    const result = await request(app.getHttpServer())
      .post('/api/v1/admin/verify/options')
      .set('Authorization', `Bearer ${member.token}`)
      .send({})
      .expect(200);
    return result.body as {
      challengeId: string;
      options: { challenge: string };
    };
  };
  const assertion = (
    challenge: string,
    settings: {
      origin?: string;
      flags?: number;
      counter?: number;
      wrongKey?: boolean;
    } = {},
  ) => {
    const origin = settings.origin ?? appConfig().webOrigin;
    const client = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin,
        crossOrigin: false,
      }),
    );
    const authData = Buffer.alloc(37);
    createHash('sha256')
      .update(new URL(appConfig().webOrigin).hostname)
      .digest()
      .copy(authData);
    authData[32] = settings.flags ?? 5;
    authData.writeUInt32BE(settings.counter ?? 1, 33);
    const signed = Buffer.concat([
      authData,
      createHash('sha256').update(client).digest(),
    ]);
    const signature = sign(
      'sha256',
      signed,
      settings.wrongKey
        ? generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey
        : key.privateKey,
    );
    return {
      id: credentialId,
      rawId: credentialId,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        authenticatorData: authData.toString('base64url'),
        clientDataJSON: client.toString('base64url'),
        signature: signature.toString('base64url'),
      },
    };
  };
  const verifyStaff = (challengeId: string, response: unknown) =>
    request(app.getHttpServer())
      .post('/api/v1/admin/verify')
      .set('Authorization', `Bearer ${member.token}`)
      .send({ challengeId, response });
  return { ...member, identity, get, options, assertion, verifyStaff };
}

void test('admin endpoints reject anonymous, forged-role and ordinary-player access', async () => {
  for (const path of ['access', 'overview', 'staff', 'activity']) {
    await request(app.getHttpServer())
      .get(`/api/v1/admin/${path}`)
      .set('x-role', 'admin')
      .expect(401);
  }
  await request(app.getHttpServer())
    .post('/api/v1/admin/verify/options')
    .send({})
    .expect(401);
  const player = await staffAccount([]);
  await player.get('access').expect(403);
  await player.get('overview').expect(403);
});

void test('exact organisation grants cannot confer platform or cross-resource access', async () => {
  const player = await staffAccount([]);
  const orgs = await database.db
    .insert(schema.organisations)
    .values(
      [1, 2].map((n) => ({
        name: `Staff scope ${n}`,
        slug: randomUUID(),
        ownerId: player.userId,
      })),
    )
    .returning();
  const [grant] = await database.db
    .insert(schema.permissionGrants)
    .values({
      userId: player.userId,
      grantedBy: player.userId,
      organisationId: orgs[0].id,
      capability: 'admin:access',
    })
    .returning();
  const access = app.get(AccessService);
  assert.deepEqual(
    await access.capabilities(player.userId, {
      type: 'organisation',
      id: orgs[0].id,
    }),
    ['admin:access'],
  );
  for (const scope of [
    { type: 'platform' } as const,
    { type: 'organisation', id: orgs[1].id } as const,
    { type: 'team', id: orgs[0].id } as const,
    { type: 'tournament', id: orgs[0].id } as const,
  ])
    assert.deepEqual(await access.capabilities(player.userId, scope), []);
  await player.get('overview').expect(403);
  await database.db
    .update(schema.permissionGrants)
    .set({ revokedAt: new Date() })
    .where(eq(schema.permissionGrants.id, grant.id));
  assert.deepEqual(
    await access.capabilities(player.userId, {
      type: 'organisation',
      id: orgs[0].id,
    }),
    [],
  );
});

void test('admin proof requires registered user-verified passkeys and does not grant other capabilities', async () => {
  const staff = await staffAccount(['admin:access', 'operations:read']);
  const jobs = () =>
    request(app.getHttpServer())
      .get('/api/v1/operations/jobs')
      .set('Authorization', `Bearer ${staff.token}`);
  const state = await staff.get('access').expect(200);
  assert.equal((state.body as { verified: boolean }).verified, false);
  await staff.get('overview').expect(403);
  await jobs().expect(403);
  const challenge = await staff.options();
  await staff
    .verifyStaff(
      challenge.challengeId,
      staff.assertion(challenge.options.challenge),
    )
    .expect(200);
  const overview = await staff.get('overview').expect(200);
  await jobs().expect(200);
  assert.ok((overview.body as { counts: { teams: number } }).counts.teams >= 0);
  await staff.get('staff').expect(403);
  await staff.get('activity').expect(403);
  await staff
    .verifyStaff(
      challenge.challengeId,
      staff.assertion(challenge.options.challenge),
    )
    .expect(403);
  await database.db
    .update(schema.authSessions)
    .set({ staffVerifiedUntil: new Date(Date.now() - 1) })
    .where(eq(schema.authSessions.tokenHash, hash(staff.token)));
  await staff.get('overview').expect(403);
  await jobs().expect(403);
});

void test('wrong origin, missing user verification and wrong signatures fail closed', async () => {
  const staff = await staffAccount();
  for (const settings of [
    { origin: 'https://untrusted.example' },
    { flags: 1 },
    { wrongKey: true },
  ]) {
    const challenge = await staff.options();
    await staff
      .verifyStaff(
        challenge.challengeId,
        staff.assertion(challenge.options.challenge, settings),
      )
      .expect(403);
    await staff.get('overview').expect(403);
  }
});

void test('staff proof is bound to one session and prevents challenge substitution and counter rollback', async () => {
  const staff = await staffAccount(['admin:access'], true);
  const other = await staffAccount();
  const challenge = await staff.options();
  await other
    .verifyStaff(
      challenge.challengeId,
      staff.assertion(challenge.options.challenge),
    )
    .expect(403);
  await staff
    .verifyStaff(
      challenge.challengeId,
      staff.assertion(challenge.options.challenge, { counter: 5 }),
    )
    .expect(200);
  const next = await staff.options();
  await staff
    .verifyStaff(
      next.challengeId,
      staff.assertion(next.options.challenge, { counter: 4 }),
    )
    .expect(403);
  const last = await staff.options();
  await staff
    .verifyStaff(
      last.challengeId,
      staff.assertion('wrong-challenge', { counter: 6 }),
    )
    .expect(403);
});

void test('staff inventory and activity expose bounded safe projections; revocation is immediate', async () => {
  const staff = await staffAccount([
    'admin:access',
    'staff:read',
    'audit:read',
  ]);
  const challenge = await staff.options();
  await staff
    .verifyStaff(
      challenge.challengeId,
      staff.assertion(challenge.options.challenge),
    )
    .expect(200);
  for (const path of ['staff', 'activity']) {
    const result = await staff.get(`${path}?limit=2&offset=0`).expect(200);
    assert.ok((result.body as { items: unknown[] }).items.length <= 2);
    assert.ok(!JSON.stringify(result.body).includes('turnkeyOrganisationId'));
    assert.ok(!JSON.stringify(result.body).includes('tokenHash'));
    assert.ok(!JSON.stringify(result.body).includes('before'));
    assert.ok(!JSON.stringify(result.body).includes(staff.email));
    await staff.get(`${path}?limit=1000`).expect(400);
  }
  await database.db
    .update(schema.permissionGrants)
    .set({ revokedAt: new Date() })
    .where(eq(schema.permissionGrants.userId, staff.userId));
  await staff.get('overview').expect(403);
  await staff.get('staff').expect(403);
  await staff.get('activity').expect(403);
});

void test('missing registered passkeys and exhausted challenge rate are denied', async () => {
  const staff = await staffAccount();
  provider.authenticators.delete(staff.identity.turnkeyUserId);
  await request(app.getHttpServer())
    .post('/api/v1/admin/verify/options')
    .set('Authorization', `Bearer ${staff.token}`)
    .send({})
    .expect(403);
  const active = await staffAccount();
  for (let n = 0; n < 5; n++) await active.options();
  await request(app.getHttpServer())
    .post('/api/v1/admin/verify/options')
    .set('Authorization', `Bearer ${active.token}`)
    .send({})
    .expect(403);
});

void test('staff managers assign and revoke exact scoped grants with atomic audit and no self escalation', async () => {
  const manager = await staffAccount([
    'admin:access',
    'staff:read',
    'staff:manage',
  ]);
  const target = await staffAccount([]);
  const proof = await manager.options();
  await manager
    .verifyStaff(proof.challengeId, manager.assertion(proof.options.challenge))
    .expect(200);
  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1/admin/staff/${path}`)
      .set('Authorization', `Bearer ${manager.token}`)
      .send(body);
  const search = await post('search', { query: target.email }).expect(200);
  assert.ok(
    (search.body as { items: { id: string }[] }).items.some(
      (u) => u.id === target.userId,
    ),
  );
  const input = {
    userId: target.userId,
    scope: 'platform',
    capability: 'audit:read',
    reason: 'Assign audit reviewer',
  };
  await post('grant', { ...input, userId: manager.userId }).expect(403);
  await post('grant', { ...input, capability: 'wallet:sign' }).expect(400);
  await post('grant', { ...input, scope: 'tournament' }).expect(400);
  const result = await Promise.all([
    post('grant', input),
    post('grant', input),
  ]);
  assert.deepEqual(
    result.map((r) => r.status),
    [200, 200],
  );
  const grants = await database.db
    .select()
    .from(schema.permissionGrants)
    .where(eq(schema.permissionGrants.userId, target.userId));
  assert.equal(grants.length, 1);
  const audit = await database.db
    .select()
    .from(schema.auditEvents)
    .where(eq(schema.auditEvents.resourceId, grants[0].id));
  assert.equal(audit.length, 1);
  await target.get('access').expect(403);
  await post('revoke', {
    grantId: grants[0].id,
    reason: 'Remove audit reviewer',
  }).expect(200);
  assert.deepEqual(
    await app
      .get(AccessService)
      .capabilities(target.userId, { type: 'platform' }),
    [],
  );
  await post('revoke', {
    grantId: grants[0].id,
    reason: 'Repeat safe revocation',
  }).expect(200);
  const after = await database.db
    .select()
    .from(schema.auditEvents)
    .where(eq(schema.auditEvents.resourceId, grants[0].id));
  assert.equal(after.length, 2);
  const org = await database.db
    .insert(schema.organisations)
    .values({
      ownerId: target.userId,
      name: 'Staff scoped organisation',
      slug: randomUUID(),
    })
    .returning();
  await post('grant', {
    ...input,
    scope: 'organisation',
    scopeId: org[0].id,
    capability: 'organisation:manage',
  }).expect(200);
  assert.deepEqual(
    await app
      .get(AccessService)
      .capabilities(target.userId, { type: 'organisation', id: org[0].id }),
    ['organisation:manage'],
  );
  await database.db
    .update(schema.authSessions)
    .set({ staffVerifiedUntil: new Date(Date.now() - 1) })
    .where(eq(schema.authSessions.tokenHash, hash(manager.token)));
  await post('grant', input).expect(403);
});
void test('ordinary staff cannot search or mutate grants', async () => {
  const staff = await staffAccount();
  const proof = await staff.options();
  await staff
    .verifyStaff(proof.challengeId, staff.assertion(proof.options.challenge))
    .expect(200);
  await request(app.getHttpServer())
    .post('/api/v1/admin/staff/search')
    .set('Authorization', `Bearer ${staff.token}`)
    .send({ query: 'Staff' })
    .expect(403);
});

void test('isolated first-admin bootstrap is single-use and concurrent revocations preserve a manager', async () => {
  const first = await staffAccount([]);
  const second = await staffAccount([]);
  const name = `hiosis_staff_${randomUUID().replaceAll('-', '')}`;
  await pool.query(`create database "${name}"`);
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${name}`;
  const isolated = new Pool({ connectionString: url.toString(), max: 4 });
  const db = drizzle(isolated, { schema });
  try {
    await migrate(db, { migrationsFolder });
    const actors: {
      userId: string;
      sessionId: string;
      capabilities: Set<string>;
    }[] = [];
    for (const member of [first, second]) {
      const [u] = await database.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, member.userId));
      const [i] = await database.db
        .select()
        .from(schema.authIdentities)
        .where(eq(schema.authIdentities.userId, member.userId));
      const [session] = await database.db
        .select()
        .from(schema.authSessions)
        .where(eq(schema.authSessions.tokenHash, hash(member.token)));
      await db.insert(schema.users).values(u);
      await db.insert(schema.authIdentities).values(i);
      await db.insert(schema.authSessions).values({
        ...session,
        staffVerifiedUntil: new Date(Date.now() + 300000),
      });
      actors.push({
        userId: u.id,
        sessionId: session.id,
        capabilities: new Set<string>(),
      });
    }
    const adapter = { db } as DatabaseService;
    const access = new AccessService(adapter);
    const admin = new AdminService(
      adapter,
      access,
      provider as unknown as TurnkeyGateway,
    );
    const service = new StaffService(
      adapter,
      admin,
      provider as unknown as TurnkeyGateway,
    );
    const boot = await Promise.allSettled([
      service.bootstrap(first.userId, 'Initial operator setup'),
      service.bootstrap(first.userId, 'Concurrent operator setup'),
    ]);
    assert.equal(boot.filter((r) => r.status === 'fulfilled').length, 1);
    await assert.rejects(
      service.bootstrap(second.userId, 'Reject repeat provisioning'),
    );
    const [initial] = await db
      .select()
      .from(schema.permissionGrants)
      .where(eq(schema.permissionGrants.capability, 'staff:manage'));
    await assert.rejects(
      service.revoke(
        actors[0],
        initial.id,
        'Cannot remove last administrator',
        randomUUID(),
      ),
    );
    await db.insert(schema.permissionGrants).values(
      ['admin:access', 'staff:manage'].map((capability) => ({
        userId: second.userId,
        grantedBy: first.userId,
        platformScope: true,
        capability,
      })),
    );
    const all = await db
      .select()
      .from(schema.permissionGrants)
      .where(eq(schema.permissionGrants.capability, 'staff:manage'));
    const a = all.find((g) => g.userId === first.userId)!;
    const b = all.find((g) => g.userId === second.userId)!;
    const result = await Promise.allSettled([
      service.revoke(
        actors[0],
        b.id,
        'Revoke second staff manager',
        randomUUID(),
      ),
      service.revoke(
        actors[1],
        a.id,
        'Revoke first staff manager',
        randomUUID(),
      ),
    ]);
    assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
    const remaining = await db
      .select()
      .from(schema.permissionGrants)
      .where(eq(schema.permissionGrants.capability, 'staff:manage'));
    assert.equal(remaining.filter((g) => !g.revokedAt).length, 1);
  } finally {
    await isolated.end();
    await pool.query(`drop database "${name}"`);
  }
});

async function p05Fixture(ownerId: string) {
  const db = database.db;
  const s = schema;
  const future = new Date('2030-01-01Z');
  const owner = (
    await db.select().from(schema.users).where(eq(schema.users.id, ownerId))
  )[0];
  const verifier = owner;
  const [game] = await db
    .insert(s.games)
    .values({
      slug: randomUUID(),
      name: 'Local test metadata',
      rosterMin: 1,
      rosterMax: 2,
      lineupSize: 1,
      requiredActiveMembers: 1,
      policy: {},
    })
    .returning();
  const [team] = await db
    .insert(s.teams)
    .values({
      ownerId: owner.id,
      gameId: game.id,
      name: 'Example team',
      normalisedName: 'example team',
    })
    .returning();
  const [member] = await db
    .insert(s.teamMembers)
    .values({ userId: owner.id, teamId: team.id, gameId: game.id })
    .returning();
  const [tournament] = await db
    .insert(s.tournaments)
    .values({
      gameId: game.id,
      ownerId: owner.id,
      category: 'community',
      name: 'Test event',
      description: 'Local test',
      slug: randomUUID(),
      capacity: 2,
      registrationOpensAt: new Date('2029-01-01Z'),
      registrationClosesAt: new Date('2029-02-01Z'),
      participantLockAt: new Date('2029-02-02Z'),
      startsAt: future,
    })
    .returning();
  const [policy] = await db
    .insert(s.eligibilityPolicies)
    .values({
      gameId: game.id,
      tournamentId: tournament.id,
      revision: 1,
      requirements: {},
      createdBy: owner.id,
    })
    .returning();
  const [rule] = await db
    .insert(s.ruleVersions)
    .values({
      tournamentId: tournament.id,
      gameId: game.id,
      eligibilityPolicyId: policy.id,
      revision: 1,
      format: 'single_elimination',
      rosterMin: 1,
      rosterMax: 2,
      lineupSize: 1,
      rules: {},
      createdBy: owner.id,
      changeReason: 'Initial rules',
    })
    .returning();
  const [evaluation] = await db
    .insert(s.eligibilityEvaluations)
    .values({
      policyId: policy.id,
      teamId: team.id,
      checkpoint: 'application',
      eligible: true,
      progress: {},
    })
    .returning();
  const applicationValues = {
    tournamentId: tournament.id,
    gameId: game.id,
    teamId: team.id,
    ruleVersionId: rule.id,
    appliedBy: owner.id,
    evaluationId: evaluation.id,
  };
  const [application] = await db
    .insert(s.applications)
    .values(applicationValues)
    .returning();
  const [entry] = await db
    .insert(s.entries)
    .values({
      applicationId: application.id,
      tournamentId: tournament.id,
      teamId: team.id,
      gameId: game.id,
      acceptedBy: owner.id,
    })
    .returning();
  const [roster] = await db
    .insert(s.rosterSnapshots)
    .values({
      entryId: entry.id,
      teamId: team.id,
      tournamentId: tournament.id,
      ruleVersionId: rule.id,
      revision: 1,
      createdBy: owner.id,
      reason: 'Initial roster',
    })
    .returning();
  const [player] = await db
    .insert(s.rosterPlayers)
    .values({
      rosterId: roster.id,
      teamId: team.id,
      membershipId: member.id,
      userId: owner.id,
      displayNameSnapshot: owner.displayName,
    })
    .returning();
  const [stage] = await db
    .insert(s.stages)
    .values({
      tournamentId: tournament.id,
      ruleVersionId: rule.id,
      ordinal: 1,
      name: 'Final',
      format: 'single_elimination',
      configuration: {},
    })
    .returning();
  const [match] = await db
    .insert(s.matches)
    .values({ tournamentId: tournament.id, stageId: stage.id, ordinal: 1 })
    .returning();
  const [participant] = await db
    .insert(s.matchParticipants)
    .values({
      matchId: match.id,
      tournamentId: tournament.id,
      entryId: entry.id,
      rosterId: roster.id,
      position: 1,
    })
    .returning();
  return {
    owner,
    verifier,
    game,
    team,
    member,
    tournament,
    policy,
    rule,
    evaluation,
    application,
    applicationValues,
    entry,
    roster,
    player,
    stage,
    match,
    participant,
  };
}

async function p05Step(member: Awaited<ReturnType<typeof staffAccount>>) {
  const proof = await member.options();
  await member
    .verifyStaff(proof.challengeId, member.assertion(proof.options.challenge))
    .expect(200);
}
function p05Post(token: string, body: object) {
  return request(app.getHttpServer())
    .post('/api/v1/governance/command')
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}
void test('P05 organisation approval, title authorisation, membership and isolation through HTTP', async () => {
  const root = await staffAccount(['admin:access', 'staff:manage']);
  const owner = await staffAccount([]);
  const outsider = await staffAccount([]);
  const delegate = await staffAccount([]);
  await p05Step(root);
  const create = await p05Post(root.token, {
    action: 'organisation_create',
    name: 'Governance test organisation',
    slug: randomUUID(),
    userId: owner.userId,
    reason: 'Create reviewed organisation',
  }).expect(200);
  const id = (create.body as { id: string }).id;
  let list = await request(app.getHttpServer())
    .get('/api/v1/governance/public/organisations')
    .expect(200);
  assert.ok(!JSON.stringify(list.body).includes(id));
  await p05Post(root.token, {
    action: 'organisation_approve',
    id,
    reason: 'Approve reviewed organisation',
  }).expect(200);
  await p05Step(owner);
  await p05Step(outsider);
  await p05Post(owner.token, {
    action: 'organisation_profile',
    id,
    name: 'Reviewed organisation',
    reason: 'Update organisation profile',
  }).expect(200);
  await p05Post(outsider.token, {
    action: 'organisation_profile',
    id,
    name: 'Wrong organisation',
    reason: 'Try another organisation',
  }).expect(403);
  const lookup = (token: string, email: string) =>
    request(app.getHttpServer())
      .post('/api/v1/governance/people')
      .set('Authorization', `Bearer ${token}`)
      .send({ scope: 'organisation', id, email });
  const found = await lookup(owner.token, delegate.email).expect(200);
  assert.deepEqual((found.body as { items: unknown[] }).items, [
    { id: delegate.userId, name: 'Immortalz player' },
  ]);
  await lookup(outsider.token, delegate.email).expect(403);
  await lookup(owner.token, 'not-an-email').expect(400);
  const missing = await lookup(
    owner.token,
    'unknown-test-person@example.com',
  ).expect(200);
  assert.deepEqual((missing.body as { items: unknown[] }).items, []);
  const game = (await p05Fixture(owner.userId)).game;
  await p05Post(owner.token, {
    action: 'title_allow',
    id,
    gameId: game.id,
    reason: 'Attempt self authorised title',
  }).expect(403);
  await p05Post(root.token, {
    action: 'title_allow',
    id,
    gameId: game.id,
    reason: 'Approve title metadata scope',
  }).expect(200);
  await p05Post(owner.token, {
    action: 'resource_grant',
    id,
    scope: 'organisation',
    userId: delegate.userId,
    capability: 'organisation:manage',
    reason: 'Delegate organisation profile',
  }).expect(200);
  await p05Step(delegate);
  await p05Post(delegate.token, {
    action: 'organisation_profile',
    id,
    name: 'Delegated profile',
    reason: 'Edit within delegated scope',
  }).expect(200);
  await p05Post(delegate.token, {
    action: 'resource_grant',
    id,
    scope: 'organisation',
    userId: outsider.userId,
    capability: 'staff:assign',
    reason: 'Try undelegated staff power',
  }).expect(403);
  await p05Post(owner.token, {
    action: 'member_remove',
    id,
    userId: delegate.userId,
    reason: 'Remove former organisation staff',
  }).expect(200);
  await p05Post(delegate.token, {
    action: 'organisation_profile',
    id,
    name: 'Revoked edit',
    reason: 'Attempt after member removal',
  }).expect(403);
  await p05Post(root.token, {
    action: 'organisation_suspend',
    id,
    reason: 'Suspend pending organisation review',
  }).expect(200);
  await p05Post(owner.token, {
    action: 'organisation_profile',
    id,
    name: 'Suspended edit',
    reason: 'Attempt while suspended',
  }).expect(403);
  await p05Post(root.token, {
    action: 'organisation_restore',
    id,
    reason: 'Restore reviewed organisation',
  }).expect(200);
  list = await request(app.getHttpServer())
    .get('/api/v1/governance/public/organisations')
    .expect(200);
  assert.ok(JSON.stringify(list.body).includes(id));
  assert.ok(!JSON.stringify(list.body).includes('ownerId'));
  await request(app.getHttpServer())
    .get('/api/v1/governance/platform')
    .set('Authorization', `Bearer ${owner.token}`)
    .expect(403);
  const event = await database.db
    .insert(schema.tournaments)
    .values({
      gameId: game.id,
      ownerId: owner.userId,
      organisationId: id,
      category: 'publisher',
      name: 'Scoped publisher test',
      description: 'Local test',
      slug: randomUUID(),
      capacity: 2,
      registrationOpensAt: new Date('2029-01-01Z'),
      registrationClosesAt: new Date('2029-02-01Z'),
      participantLockAt: new Date('2029-02-02Z'),
      startsAt: new Date('2030-01-01Z'),
    })
    .returning();
  const check = () =>
    request(app.getHttpServer())
      .post('/api/v1/governance/check')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        scope: 'tournament',
        id: event[0].id,
        capability: 'tournament:manage',
      });
  await check().expect(200);
  await p05Post(root.token, {
    action: 'title_revoke',
    id,
    gameId: game.id,
    reason: 'Remove publisher title permission',
  }).expect(200);
  await check().expect(403);
});
void test('P05 match roles separate score editing and verification and reject roster conflicts', async () => {
  const owner = await staffAccount([]);
  const auditor = await staffAccount([]);
  const verifier = await staffAccount([]);
  const attacker = await staffAccount([]);
  const f = await p05Fixture(owner.userId);
  const key = provider.authenticators.get(owner.identity.turnkeyUserId)![0];
  await database.db.insert(schema.staffPasskeyCounters).values({
    userId: owner.userId,
    credentialId: key.credentialId,
    publicKeyHash: hash(key.credential.publicKey),
    counter: 0,
  });
  await p05Step(owner);
  await p05Step(attacker);
  const assign = (userId: string, capability: string) =>
    p05Post(owner.token, {
      action: 'match_assign',
      id: f.match.id,
      userId,
      capability,
      reason: 'Assign independent match staff',
    });
  await assign(owner.userId, 'audit').expect(403);
  await assign(auditor.userId, 'audit').expect(200);
  await assign(auditor.userId, 'verify').expect(403);
  await assign(verifier.userId, 'verify').expect(200);
  const workspace = await request(app.getHttpServer())
    .get('/api/v1/governance/workspace')
    .set('Authorization', `Bearer ${owner.token}`)
    .expect(200);
  const managed = (
    workspace.body as { tournaments: { id: string; assignments: unknown[] }[] }
  ).tournaments.find((t) => t.id === f.tournament.id);
  assert.equal(managed?.assignments.length, 2);
  await p05Step(auditor);
  await p05Step(verifier);
  const check = (token: string, capability: string) =>
    request(app.getHttpServer())
      .post('/api/v1/governance/check')
      .set('Authorization', `Bearer ${token}`)
      .send({ scope: 'match', id: f.match.id, capability });
  await check(auditor.token, 'audit').expect(200);
  await check(auditor.token, 'verify').expect(403);
  await check(verifier.token, 'verify').expect(200);
  await check(verifier.token, 'broadcast').expect(403);
  await check(attacker.token, 'audit').expect(403);
  await p05Post(owner.token, {
    action: 'resource_grant',
    id: f.tournament.id,
    scope: 'tournament',
    userId: attacker.userId,
    capability: 'broadcast:publish',
    reason: 'Delegate only broadcast permission',
  }).expect(200);
  const service = app.get(AccessService);
  const actor = {
    userId: attacker.userId,
    sessionId: (await auth.authenticate(attacker.token)).session.id,
    capabilities: new Set<string>(),
  };
  await assert.rejects(
    service.resource(actor, 'scores:edit', {
      type: 'tournament',
      id: f.tournament.id,
    }),
  );
  const other = await p05Fixture(owner.userId);
  await assert.rejects(
    service.resource(actor, 'broadcast:publish', {
      type: 'tournament',
      id: other.tournament.id,
    }),
  );
  await database.db
    .update(schema.teams)
    .set({ ownerId: attacker.userId })
    .where(eq(schema.teams.id, f.team.id));
  await database.db
    .update(schema.teamMembers)
    .set({ leftAt: new Date() })
    .where(eq(schema.teamMembers.id, f.member.id));
  await database.db.insert(schema.matchStaff).values({
    matchId: f.match.id,
    userId: owner.userId,
    assignedBy: owner.userId,
    capability: 'verify',
  });
  await check(owner.token, 'verify').expect(403);
  await database.db.insert(schema.resultRevisions).values({
    matchId: f.match.id,
    tournamentId: f.tournament.id,
    ruleVersionId: f.rule.id,
    revision: 1,
    enteredBy: verifier.userId,
    observationBasis: 'staff_observation',
    reason: 'Observed test match',
  });
  await check(verifier.token, 'verify').expect(403);
  await p05Post(owner.token, {
    action: 'match_revoke',
    id: f.match.id,
    userId: verifier.userId,
    capability: 'verify',
    reason: 'Replace independent verifier',
  }).expect(200);
  await check(verifier.token, 'verify').expect(403);
});
void test('P05 recovery needs two distinct current managers and consumes browser-bound approval once', async () => {
  const target = await staffAccount(['admin:access', 'staff:manage']);
  const a = await staffAccount(['admin:access', 'staff:manage']);
  const b = await staffAccount(['admin:access', 'staff:manage']);
  await p05Step(target);
  await p05Step(a);
  await p05Step(b);
  const recovery = await verified(target.email, target.key, true, randomUUID());
  const held = await recovery.finish().expect(200);
  const id = (held.body as { recoveryRequestId: string }).recoveryRequestId;
  assert.ok(id);
  const decide = (token: string) =>
    p05Post(token, {
      action: 'recovery_decide',
      id,
      decision: 'approve',
      reason: 'Verified identity independently',
    });
  await decide(target.token).expect(403);
  await decide(a.token).expect(200);
  await decide(a.token).expect(200);
  assert.equal(
    (
      await database.db
        .select()
        .from(schema.recoveryApprovals)
        .where(eq(schema.recoveryApprovals.recoveryId, id))
    ).length,
    1,
  );
  const pending = await recovery.finish().expect(200);
  assert.equal(
    (pending.body as { reviewRequired: boolean }).reviewRequired,
    true,
  );
  await decide(b.token).expect(200);
  const inventory = await request(app.getHttpServer())
    .get('/api/v1/governance/platform')
    .set('Authorization', `Bearer ${a.token}`)
    .expect(200);
  const reviewed = (
    inventory.body as { recoveries: { id: string; approvals: unknown[] }[] }
  ).recoveries.find((r) => r.id === id);
  assert.equal(reviewed?.approvals.length, 2);
  const wrong = await verified(target.email, browserKey(), true, randomUUID());
  assert.equal(
    ((await wrong.finish().expect(200)).body as { reviewRequired: boolean })
      .reviewRequired,
    true,
  );
  await database.db
    .update(schema.authChallenges)
    .set({ expiresAt: new Date(Date.now() - 1) })
    .where(
      eq(schema.authChallenges.id, responseBody(recovery.started).challengeId),
    );
  await recovery.finish().expect(401);
  await database.db
    .update(schema.authRateLimits)
    .set({ windowStartedAt: new Date(Date.now() - 181000) })
    .where(eq(schema.authRateLimits.key, hash(`otp-email:${target.email}`)));
  const fresh = await verified(target.email, target.key, true, randomUUID());
  const recovered = await fresh.finish().expect(200);
  assert.ok((recovered.body as { token: string }).token);
  await assert.rejects(auth.authenticate(target.token));
  await recovery.finish().expect(401);
  assert.equal(
    (
      await database.db
        .select()
        .from(schema.privilegedRecoveries)
        .where(eq(schema.privilegedRecoveries.id, id))
    )[0].state,
    'consumed',
  );
});

void test('P05 newly registered provider passkeys cannot bypass staff trust review', async () => {
  const staff = await staffAccount();
  const unknownId = Buffer.from(randomUUID()).toString('base64url');
  const registered = provider.authenticators.get(staff.identity.turnkeyUserId)!;
  registered.push({ ...registered[0], credentialId: unknownId });
  const response = await request(app.getHttpServer())
    .post('/api/v1/admin/verify/options')
    .set('Authorization', `Bearer ${staff.token}`)
    .send({})
    .expect(200);
  const body = response.body as {
    challengeId: string;
    options: { challenge: string; allowCredentials: { id: string }[] };
  };
  assert.ok(!body.options.allowCredentials.some((c) => c.id === unknownId));
  const proof = staff.assertion(body.options.challenge);
  proof.id = unknownId;
  proof.rawId = unknownId;
  await staff.verifyStaff(body.challengeId, proof).expect(403);
});

void test('P05 platform management does not confer score or match roles; official ownership grants no implicit staff power', async () => {
  const root = await staffAccount(['admin:access', 'staff:manage']);
  const owner = await staffAccount([]);
  const f = await p05Fixture(owner.userId);
  const otherTeam = await p05Fixture(root.userId);
  const ownerActor = {
    userId: owner.userId,
    sessionId: (await auth.authenticate(owner.token)).session.id,
    capabilities: new Set<string>(),
  };
  await app
    .get(AccessService)
    .resource(ownerActor, 'team:manage', { type: 'team', id: f.team.id });
  await assert.rejects(
    app.get(AccessService).resource(ownerActor, 'team:manage', {
      type: 'team',
      id: otherTeam.team.id,
    }),
  );
  await p05Step(root);
  const actor = {
    userId: root.userId,
    sessionId: (await auth.authenticate(root.token)).session.id,
    capabilities: new Set<string>(),
  };
  await assert.rejects(
    app.get(AccessService).resource(actor, 'scores:edit', {
      type: 'tournament',
      id: f.tournament.id,
    }),
  );
  const key = provider.authenticators.get(owner.identity.turnkeyUserId)![0];
  await database.db.insert(schema.staffPasskeyCounters).values({
    userId: owner.userId,
    credentialId: key.credentialId,
    publicKeyHash: hash(key.credential.publicKey),
    counter: 0,
  });
  await p05Step(owner);
  await database.db
    .update(schema.tournaments)
    .set({ category: 'official' })
    .where(eq(schema.tournaments.id, f.tournament.id));
  await request(app.getHttpServer())
    .post('/api/v1/governance/check')
    .set('Authorization', `Bearer ${owner.token}`)
    .send({
      scope: 'tournament',
      id: f.tournament.id,
      capability: 'tournament:manage',
    })
    .expect(403);
  await request(app.getHttpServer())
    .post('/api/v1/governance/check')
    .set('Authorization', `Bearer ${root.token}`)
    .send({ scope: 'match', id: f.match.id, capability: 'audit' })
    .expect(403);
  await request(app.getHttpServer())
    .get('/api/v1/governance/workspace')
    .set('x-role', 'admin')
    .expect(401);
});

void test('P05 recovery rejects expired or rejected reviews and rechecks revoked reviewers', async () => {
  const target = await staffAccount(['admin:access', 'staff:manage']);
  const a = await staffAccount(['admin:access', 'staff:manage']);
  const b = await staffAccount(['admin:access', 'staff:manage']);
  await p05Step(a);
  await p05Step(b);
  const recovery = await verified(target.email, target.key, true, randomUUID());
  const id = (
    (await recovery.finish().expect(200)).body as { recoveryRequestId: string }
  ).recoveryRequestId;
  const decide = (token: string, decision: 'approve' | 'reject') =>
    p05Post(token, {
      action: 'recovery_decide',
      id,
      decision,
      reason: 'Independent recovery review',
    });
  await decide(a.token, 'approve').expect(200);
  await decide(b.token, 'approve').expect(200);
  await database.db
    .update(schema.permissionGrants)
    .set({ revokedAt: new Date() })
    .where(eq(schema.permissionGrants.userId, b.userId));
  const held = await recovery.finish().expect(200);
  assert.equal((held.body as { reviewRequired: boolean }).reviewRequired, true);
  assert.equal((held.body as { token?: string }).token, undefined);
  await database.db
    .update(schema.privilegedRecoveries)
    .set({ expiresAt: new Date(Date.now() - 1) })
    .where(eq(schema.privilegedRecoveries.id, id));
  await decide(a.token, 'approve').expect(409);
  assert.equal(
    ((await recovery.finish().expect(200)).body as { reviewRequired: boolean })
      .reviewRequired,
    true,
  );
  const separate = await staffAccount(['admin:access', 'staff:manage']);
  const denied = await verified(
    separate.email,
    separate.key,
    true,
    randomUUID(),
  );
  const deniedId = (
    (await denied.finish().expect(200)).body as { recoveryRequestId: string }
  ).recoveryRequestId;
  await p05Post(a.token, {
    action: 'recovery_decide',
    id: deniedId,
    decision: 'approve',
    reason: 'Initial independent review',
  }).expect(200);
  await p05Post(a.token, {
    action: 'recovery_decide',
    id: deniedId,
    decision: 'reject',
    reason: 'Identity could not be confirmed',
  }).expect(200);
  await p05Post(a.token, {
    action: 'recovery_decide',
    id: deniedId,
    decision: 'approve',
    reason: 'Cannot reopen rejected review',
  }).expect(409);
  assert.equal(
    ((await denied.finish().expect(200)).body as { reviewRequired: boolean })
      .reviewRequired,
    true,
  );
  await request(app.getHttpServer())
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${target.token}`)
    .expect(200);
});

void test('P05 a pending passkey assertion cannot restore credential trust changed concurrently', async () => {
  const staff = await staffAccount();
  const response = await request(app.getHttpServer())
    .post('/api/v1/admin/verify/options')
    .set('Authorization', `Bearer ${staff.token}`)
    .send({})
    .expect(200);
  const options = response.body as {
    challengeId: string;
    options: { challenge: string };
  };
  let pending: Promise<request.Response> | undefined;
  await database.db.transaction(async (tx) => {
    await tx
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, staff.userId))
      .for('update');
    pending = staff
      .verifyStaff(
        options.challengeId,
        staff.assertion(options.options.challenge),
      )
      .then((r) => r);
    const deadline = Date.now() + 10000;
    let consumed = false;
    while (Date.now() < deadline) {
      const [nonce] = await database.db
        .select()
        .from(schema.staffAuthChallenges)
        .where(eq(schema.staffAuthChallenges.id, options.challengeId));
      if (nonce.usedAt) {
        consumed = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(consumed, 'verification reached the protected counter update');
    await tx
      .delete(schema.staffPasskeyCounters)
      .where(eq(schema.staffPasskeyCounters.userId, staff.userId));
    await tx.insert(schema.staffPasskeyCounters).values({
      userId: staff.userId,
      credentialId: Buffer.from(randomUUID()).toString('base64url'),
      publicKeyHash: 'f'.repeat(64),
      counter: 0,
    });
  });
  assert.equal((await pending!).status, 403);
  const [session] = await database.db
    .select()
    .from(schema.authSessions)
    .where(eq(schema.authSessions.tokenHash, hash(staff.token)));
  assert.equal(session.staffVerifiedUntil, null);
});

const p06Post = (token: string, path: string, body: object) =>
  request(app.getHttpServer())
    .post(`/api/v1/catalogue/${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
const p06Get = (token: string, path: string) =>
  request(app.getHttpServer())
    .get(`/api/v1/catalogue/${path}`)
    .set('Authorization', `Bearer ${token}`);
const p06Title = () => ({
  name: 'Launch test title',
  slug: `launch-${randomUUID()}`,
  description: 'Platform metadata only',
  rosterMin: 3,
  rosterMax: 4,
  lineupSize: 3,
  requiredActiveMembers: 3,
  substitutes: 1,
  activeTeamCapacity: 64,
  formats: ['single_elimination', 'placement_heats'],
  publication: 'published',
  reason: 'Publish reviewed tournament defaults',
});
async function p06Root() {
  const root = await staffAccount([
    'admin:access',
    'staff:manage',
    'titles:manage',
    'profiles:confirm',
  ]);
  await p05Step(root);
  return root;
}

async function p06PublicIds() {
  const ids: string[] = [];
  for (let offset = 0; ; offset += 20) {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/catalogue/titles?offset=${offset}`)
      .expect(200);
    const page = response.body as { items: { id: string }[]; total: number };
    ids.push(...page.items.map((t) => t.id));
    if (offset + 20 >= page.total) break;
  }
  return ids;
}
void test('P06 catalogue publishing validates configuration, authority, concurrency and archival', async () => {
  const root = await staffAccount(['admin:access', 'titles:manage']);
  const player = await account(randomUUID());
  await p06Get(root.token, 'manage').expect(403);
  await p05Step(root);
  await request(app.getHttpServer())
    .get('/api/v1/catalogue/manage')
    .expect(401);
  await p06Post(player.token, 'titles/save', p06Title()).expect(403);
  await p06Post(root.token, 'titles/save', {
    ...p06Title(),
    lineupSize: 5,
  }).expect(400);
  await p06Post(root.token, 'titles/save', {
    ...p06Title(),
    formats: ['unsupported_engine'],
  }).expect(400);
  const input = { ...p06Title(), publication: 'draft' };
  const draft = (await p06Post(root.token, 'titles/save', input).expect(200))
    .body as { id: string; version: number };
  const publicList = await request(app.getHttpServer())
    .get('/api/v1/catalogue/titles?offset=0')
    .expect(200);
  assert.ok(!JSON.stringify(publicList.body).includes(draft.id));
  await p06Post(player.token, 'profiles/select', { gameId: draft.id }).expect(
    409,
  );
  const published = (
    await p06Post(root.token, 'titles/save', {
      ...input,
      id: draft.id,
      version: draft.version,
      publication: 'published',
    }).expect(200)
  ).body as { id: string; version: number };
  const visible = await request(app.getHttpServer())
    .get('/api/v1/catalogue/titles')
    .expect(200);
  assert.ok((await p06PublicIds()).includes(draft.id));
  assert.ok(!JSON.stringify(visible.body).includes('policy'));
  const updates = await Promise.all([
    p06Post(root.token, 'titles/save', {
      ...input,
      id: published.id,
      version: published.version,
      publication: 'published',
      name: 'First change',
    }),
    p06Post(root.token, 'titles/save', {
      ...input,
      id: published.id,
      version: published.version,
      publication: 'published',
      name: 'Second change',
    }),
  ]);
  assert.deepEqual(updates.map((r) => r.status).sort(), [200, 409]);
  await assert.rejects(
    database.db
      .update(schema.games)
      .set({
        policy: { catalogueVersion: 1, formats: ['unknown'], substitutes: 1 },
      })
      .where(eq(schema.games.id, draft.id)),
  );
  const [current] = await database.db
    .select()
    .from(schema.games)
    .where(eq(schema.games.id, draft.id));
  await p06Post(root.token, 'titles/archive', {
    id: draft.id,
    version: current.version,
    reason: 'Archive retired launch metadata',
  }).expect(200);
  await p06Post(player.token, 'profiles/select', { gameId: draft.id }).expect(
    409,
  );
  await request(app.getHttpServer())
    .get('/api/v1/catalogue/titles')
    .expect(200);
  assert.ok(!(await p06PublicIds()).includes(draft.id));
});

void test('P06 independent player profiles preserve handle decisions and reject stale or self reviews', async () => {
  const root = await p06Root();
  const player = await account(randomUUID());
  const outsider = await account(randomUUID());
  const titleA = (
    await p06Post(root.token, 'titles/save', p06Title()).expect(200)
  ).body as { id: string; version: number };
  const titleB = (
    await p06Post(root.token, 'titles/save', p06Title()).expect(200)
  ).body as { id: string; version: number };
  const selected = await Promise.all([
    p06Post(player.token, 'profiles/select', { gameId: titleA.id }),
    p06Post(player.token, 'profiles/select', { gameId: titleA.id }),
  ]);
  assert.ok(selected.every((r) => r.status === 200));
  assert.equal(
    (selected[0].body as { id: string }).id,
    (selected[1].body as { id: string }).id,
  );
  await p06Post(player.token, 'profiles/select', { gameId: titleB.id }).expect(
    200,
  );
  await p06Get(outsider.token, `profiles/${titleA.id}`).expect(404);
  let profile = selected[0].body as { id: string; version: number };
  profile = (
    await p06Post(player.token, 'profiles/handle', {
      gameId: titleA.id,
      version: profile.version,
      handle: 'Player One',
    }).expect(200)
  ).body as typeof profile;
  await p06Post(player.token, 'profiles/handle', {
    gameId: titleA.id,
    version: profile.version,
    handle: 'Forged',
    userId: root.userId,
  }).expect(400);
  await p06Post(player.token, 'review/decision', {
    profileId: profile.id,
    version: profile.version,
    decision: 'confirm',
    reason: 'Try self granting identity',
  }).expect(403);
  const queued = await p06Post(root.token, 'review/queue', {
    offset: 0,
  }).expect(200);
  let queuePage = queued.body as { items: { id: string }[]; hasMore: boolean };
  let found = queuePage.items.some((p) => p.id === profile.id);
  let pageOffset = 20;
  while (!found && queuePage.hasMore) {
    queuePage = (
      await p06Post(root.token, 'review/queue', { offset: pageOffset }).expect(
        200,
      )
    ).body as typeof queuePage;
    found = queuePage.items.some((p) => p.id === profile.id);
    pageOffset += 20;
  }
  assert.ok(found);
  const reviewed = await p06Post(root.token, 'review/decision', {
    profileId: profile.id,
    version: profile.version,
    decision: 'confirm',
    reason: 'Handle reviewed against staff records',
  }).expect(200);
  let detail = (await p06Get(player.token, `profiles/${titleA.id}`).expect(200))
    .body as {
    profile: { version: number; status: string };
    history: unknown[];
  };
  assert.equal(detail.profile.status, 'confirmed');
  await p06Post(player.token, 'profiles/handle', {
    gameId: titleA.id,
    version: detail.profile.version,
    handle: 'Player Two',
  }).expect(200);
  await p06Post(root.token, 'review/decision', {
    profileId: profile.id,
    version: (reviewed.body as { version: number }).version,
    decision: 'confirm',
    reason: 'Reject a stale queued handle',
  }).expect(409);
  detail = (await p06Get(player.token, `profiles/${titleA.id}`).expect(200))
    .body as typeof detail;
  assert.equal(detail.profile.status, 'pending');
  const other = (
    await p06Get(player.token, `profiles/${titleB.id}`).expect(200)
  ).body as { profile: { handle: null } };
  assert.equal(other.profile.handle, null);
  await p06Post(root.token, 'review/decision', {
    profileId: profile.id,
    version: detail.profile.version,
    decision: 'reject',
    reason: 'Handle needs an internal correction',
  }).expect(200);
  detail = (await p06Get(player.token, `profiles/${titleA.id}`).expect(200))
    .body as typeof detail;
  assert.equal(detail.profile.status, 'rejected');
  await p06Post(player.token, 'profiles/handle', {
    gameId: titleA.id,
    version: detail.profile.version,
    handle: 'Player Two',
  }).expect(200);
  detail = (await p06Get(player.token, `profiles/${titleA.id}`).expect(200))
    .body as typeof detail;
  assert.equal(detail.profile.status, 'pending');
  assert.equal(detail.history.length, 6);
  const own = (
    await p06Post(root.token, 'profiles/select', { gameId: titleA.id }).expect(
      200,
    )
  ).body as { id: string; version: number };
  const ownHandle = (
    await p06Post(root.token, 'profiles/handle', {
      gameId: titleA.id,
      version: own.version,
      handle: 'Staff player',
    }).expect(200)
  ).body as { version: number };
  await p06Post(root.token, 'review/decision', {
    profileId: own.id,
    version: ownHandle.version,
    decision: 'confirm',
    reason: 'Cannot confirm own identity',
  }).expect(403);
  const race = await Promise.all([
    p06Post(player.token, 'profiles/handle', {
      gameId: titleA.id,
      version: detail.profile.version,
      handle: 'Concurrent handle',
    }),
    p06Post(root.token, 'review/decision', {
      profileId: profile.id,
      version: detail.profile.version,
      decision: 'confirm',
      reason: 'Concurrent independent review',
    }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  await p06Post(root.token, 'titles/archive', {
    id: titleA.id,
    version: titleA.version,
    reason: 'Retire title while preserving history',
  }).expect(200);
  const archived = (
    await p06Get(player.token, `profiles/${titleA.id}`).expect(200)
  ).body as { title: { state: string }; history: unknown[] };
  assert.equal(archived.title.state, 'archived');
  assert.ok(archived.history.length >= 6);
  await p06Post(player.token, 'profiles/handle', {
    gameId: titleA.id,
    version: detail.profile.version,
    handle: 'Archived edit',
  }).expect(409);
});

void test('P06 organisation confirmation is limited to approved titles and current scoped reviewers', async () => {
  const root = await p06Root();
  const owner = await staffAccount([]);
  const player = await account(randomUUID());
  const outsider = await staffAccount([]);
  const a = (await p06Post(root.token, 'titles/save', p06Title()).expect(200))
    .body as { id: string };
  const b = (await p06Post(root.token, 'titles/save', p06Title()).expect(200))
    .body as { id: string };
  const org = (
    await p05Post(root.token, {
      action: 'organisation_create',
      name: 'P06 publisher',
      slug: `p06-${randomUUID()}`,
      userId: owner.userId,
      reason: 'Create approved profile-review workspace',
    }).expect(200)
  ).body as { id: string };
  await p05Post(root.token, {
    action: 'organisation_approve',
    id: org.id,
    reason: 'Approve scoped handle-review organisation',
  }).expect(200);
  await p05Post(root.token, {
    action: 'title_allow',
    id: org.id,
    gameId: a.id,
    reason: 'Authorise only first catalogue title',
  }).expect(200);
  await p05Step(owner);
  const profiles: { id: string; version: number }[] = [];
  for (const title of [a, b]) {
    const p = (
      await p06Post(player.token, 'profiles/select', {
        gameId: title.id,
      }).expect(200)
    ).body as { id: string; version: number };
    profiles.push(
      (
        await p06Post(player.token, 'profiles/handle', {
          gameId: title.id,
          version: p.version,
          handle: 'Scoped player',
        }).expect(200)
      ).body as typeof p,
    );
  }
  const queue: unknown = (
    await p06Post(owner.token, 'review/queue', {
      organisationId: org.id,
      offset: 0,
    }).expect(200)
  ).body;
  assert.ok(JSON.stringify(queue).includes(profiles[0].id));
  assert.ok(!JSON.stringify(queue).includes(profiles[1].id));
  await p06Post(owner.token, 'review/queue', { offset: 0 }).expect(403);
  const review = (token: string, p: { id: string; version: number }) =>
    p06Post(token, 'review/decision', {
      organisationId: org.id,
      profileId: p.id,
      version: p.version,
      decision: 'confirm',
      reason: 'Scoped independent handle review',
    });
  await review(owner.token, profiles[1]).expect(403);
  await review(outsider.token, profiles[0]).expect(403);
  await review(owner.token, profiles[0]).expect(200);
  const changed = (
    await p06Post(player.token, 'profiles/handle', {
      gameId: a.id,
      version: profiles[0].version + 1,
      handle: 'Delegated review',
    }).expect(200)
  ).body as { id: string; version: number };
  await p05Post(owner.token, {
    action: 'resource_grant',
    id: org.id,
    scope: 'organisation',
    userId: outsider.userId,
    capability: 'profiles:confirm',
    reason: 'Delegate title-limited identity review',
  }).expect(200);
  await p05Step(outsider);
  await review(outsider.token, changed).expect(200);
  await p05Post(owner.token, {
    action: 'resource_revoke',
    id: org.id,
    scope: 'organisation',
    userId: outsider.userId,
    capability: 'profiles:confirm',
    reason: 'Revoke delegated identity review',
  }).expect(200);
  await review(outsider.token, {
    id: changed.id,
    version: changed.version + 1,
  }).expect(403);
  await p05Post(root.token, {
    action: 'title_revoke',
    id: org.id,
    gameId: a.id,
    reason: 'Withdraw title review authorisation',
  }).expect(200);
  await review(owner.token, {
    id: changed.id,
    version: changed.version + 1,
  }).expect(403);

  await p05Post(root.token, {
    action: 'organisation_suspend',
    id: org.id,
    reason: 'Suspend organisation pending new review',
  }).expect(200);
  await p06Post(owner.token, 'review/queue', {
    organisationId: org.id,
    offset: 0,
  }).expect(403);
});

void test('P06 profiles use verified lineups, locked rosters, title-scoped records and safe projections', async () => {
  const root = await p06Root();
  const player = await account(randomUUID());
  const f = await p05Fixture(player.userId);
  const other = await p05Fixture(player.userId);
  for (const fixture of [f, other])
    await database.db
      .update(schema.games)
      .set({
        publishedAt: new Date(),
        policy: {
          catalogueVersion: 1,
          formats: ['single_elimination'],
          substitutes: 1,
        },
      })
      .where(eq(schema.games.id, fixture.game.id));

  const [extraTeam] = await database.db
    .insert(schema.teams)
    .values({
      gameId: f.game.id,
      ownerId: root.userId,
      name: 'Capacity extra',
      normalisedName: 'capacity extra',
    })
    .returning();
  await database.db.insert(schema.registryAllocations).values([
    { gameId: f.game.id, teamId: f.team.id },
    { gameId: f.game.id, teamId: extraTeam.id },
  ]);
  const defaults = {
    ...p06Title(),
    id: f.game.id,
    version: f.game.version,
    slug: f.game.slug,
    name: f.game.name,
    activeTeamCapacity: 1,
  };
  await p06Post(root.token, 'titles/save', defaults).expect(409);
  await p06Post(root.token, 'titles/save', {
    ...defaults,
    activeTeamCapacity: 2,
  }).expect(200);
  const [unchangedRule] = await database.db
    .select()
    .from(schema.ruleVersions)
    .where(eq(schema.ruleVersions.id, f.rule.id));
  assert.equal(unchangedRule.lineupSize, 1);
  assert.equal(unchangedRule.rosterMax, 2);
  await p06Post(player.token, 'profiles/select', { gameId: f.game.id }).expect(
    200,
  );
  await database.db
    .update(schema.rosterSnapshots)
    .set({ lockedAt: new Date() })
    .where(eq(schema.rosterSnapshots.id, f.roster.id));
  await database.db.insert(schema.matchLineups).values({
    participantId: f.participant.id,
    rosterId: f.roster.id,
    rosterPlayerId: f.player.id,
  });
  await database.db
    .update(schema.matches)
    .set({
      state: 'completed',
      startedAt: new Date(Date.now() - 120000),
      endedAt: new Date(Date.now() - 60000),
    })
    .where(eq(schema.matches.id, f.match.id));
  const [revision] = await database.db
    .insert(schema.resultRevisions)
    .values({
      matchId: f.match.id,
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 1,
      enteredBy: root.userId,
      observationBasis: 'staff_observation',
      reason: 'PRIVATE_OBSERVATION_NOT_FOR_PROFILE',
    })
    .returning();
  await database.db.insert(schema.resultScores).values({
    matchId: f.match.id,
    resultRevisionId: revision.id,
    participantId: f.participant.id,
    points: '9',
    outcome: 'win',
    metrics: { private: 'PRIVATE_METRICS' },
  });
  let detail = (await p06Get(player.token, `profiles/${f.game.id}`).expect(200))
    .body as {
    progress: { verifiedMatches: number; activeTeams: number };
    results: unknown[];
    participation: unknown[];
    achievements: unknown[];
    placements: unknown[];
    suspensions: unknown[];
    activity: unknown[];
  };
  assert.equal(detail.progress.verifiedMatches, 0);
  assert.deepEqual(detail.results, []);
  await database.db
    .update(schema.resultRevisions)
    .set({ state: 'verified', verifiedBy: root.userId, verifiedAt: new Date() })
    .where(eq(schema.resultRevisions.id, revision.id));
  await database.db.insert(schema.teamActivity).values({
    teamId: f.team.id,
    type: 'verified_match',
    sourceKey: randomUUID(),
    occurredAt: new Date(),
    details: { private: 'PRIVATE_ACTIVITY' },
  });
  await database.db.insert(schema.suspensions).values({
    userId: player.userId,
    gameId: other.game.id,
    startsAt: new Date(Date.now() - 1000),
    reason: 'OTHER_TITLE_SUSPENSION',
    issuedBy: root.userId,
  });
  await database.db.insert(schema.eligibilityEvaluations).values({
    policyId: f.policy.id,
    userId: player.userId,
    checkpoint: 'preparation',
    eligible: true,
    progress: { private: 'PRIVATE_ELIGIBILITY' },
  });
  const [snapshot] = await database.db
    .insert(schema.standingSnapshots)
    .values({
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 1,
      final: true,
      publishedAt: new Date(),
      createdBy: root.userId,
    })
    .returning();
  await database.db.insert(schema.standingRows).values({
    snapshotId: snapshot.id,
    tournamentId: f.tournament.id,
    entryId: f.entry.id,
    position: 1,
    played: 1,
    wins: 1,
    points: '9',
    progression: 'qualified',
    tiebreakValues: {},
  });
  const [issuer] = await database.db
    .insert(schema.achievementIssuers)
    .values({
      tournamentId: f.tournament.id,
      category: 'community',
      nameSnapshot: 'Community organiser',
      approvedBy: root.userId,
      approvedTypes: ['community_win'],
      signingKeyRef: 'PRIVATE_ISSUER',
    })
    .returning();
  await database.db.insert(schema.achievements).values({
    tournamentId: f.tournament.id,
    issuerId: issuer.id,
    category: 'community',
    teamId: f.team.id,
    type: 'community_win',
    basisSnapshotId: snapshot.id,
    basis: { private: 'PRIVATE_AWARD_BASIS' },
    awardKey: randomUUID(),
  });
  detail = (await p06Get(player.token, `profiles/${f.game.id}`).expect(200))
    .body as typeof detail;
  assert.equal(detail.progress.verifiedMatches, 1);
  assert.equal(detail.results.length, 1);
  assert.equal(detail.participation.length, 1);
  assert.equal(detail.achievements.length, 1);
  assert.equal(detail.placements.length, 1);
  assert.equal(detail.suspensions.length, 0);
  assert.equal(detail.activity.length, 1);
  assert.ok(!JSON.stringify(detail).includes('PRIVATE_'));
  assert.ok(!JSON.stringify(detail).includes(other.game.id));

  await database.db
    .update(schema.resultRevisions)
    .set({ state: 'superseded' })
    .where(eq(schema.resultRevisions.id, revision.id));
  const [replacement] = await database.db
    .insert(schema.resultRevisions)
    .values({
      matchId: f.match.id,
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 2,
      state: 'verified',
      enteredBy: root.userId,
      verifiedBy: root.userId,
      verifiedAt: new Date(),
      observationBasis: 'staff_observation',
      reason: 'Correct fixture result',
    })
    .returning();
  await database.db.insert(schema.resultScores).values({
    matchId: f.match.id,
    resultRevisionId: replacement.id,
    participantId: f.participant.id,
    points: '11',
    outcome: 'win',
    metrics: {},
  });
  const corrected = (
    await p06Get(player.token, `profiles/${f.game.id}`).expect(200)
  ).body as {
    results: { id: string }[];
    progress: { verifiedMatches: number };
  };
  assert.equal(corrected.results.length, 1);
  assert.equal(corrected.results[0].id, replacement.id);
  assert.equal(corrected.progress.verifiedMatches, 1);
  await database.db.insert(schema.suspensions).values({
    userId: player.userId,
    startsAt: new Date(Date.now() - 1000),
    reason: 'Platform-wide fixture hold',
    issuedBy: root.userId,
  });
  const held = (await p06Get(player.token, `profiles/${f.game.id}`).expect(200))
    .body as { suspensions: { scope: string }[] };
  assert.equal(held.suspensions.length, 1);
  assert.equal(held.suspensions[0].scope, 'platform');
  const newcomer = await account(randomUUID());
  await p06Post(newcomer.token, 'profiles/select', {
    gameId: f.game.id,
  }).expect(200);
  await database.db
    .insert(schema.teamMembers)
    .values({ userId: newcomer.userId, teamId: f.team.id, gameId: f.game.id });
  const newcomerDetail = (
    await p06Get(newcomer.token, `profiles/${f.game.id}`).expect(200)
  ).body as typeof detail;
  assert.equal(newcomerDetail.progress.activeTeams, 1);
  assert.equal(newcomerDetail.progress.verifiedMatches, 0);
  assert.equal(newcomerDetail.achievements.length, 0);
  assert.equal(newcomerDetail.participation.length, 0);
  assert.equal(newcomerDetail.activity.length, 0);
  await database.db
    .update(schema.teamMembers)
    .set({ leftAt: new Date() })
    .where(eq(schema.teamMembers.id, f.member.id));
  const historical = (
    await p06Get(player.token, `profiles/${f.game.id}`).expect(200)
  ).body as typeof detail;
  assert.equal(historical.progress.activeTeams, 0);
  assert.equal(historical.progress.verifiedMatches, 1);
  assert.equal(historical.achievements.length, 1);
  await database.db
    .update(schema.tournaments)
    .set({ state: 'in_progress' })
    .where(eq(schema.tournaments.id, f.tournament.id));
  const [currentTitle] = await database.db
    .select()
    .from(schema.games)
    .where(eq(schema.games.id, f.game.id));
  await p06Post(root.token, 'titles/archive', {
    id: f.game.id,
    version: currentTitle.version,
    reason: 'Prevent archival during active competition',
  }).expect(409);
  await database.db
    .update(schema.tournaments)
    .set({ state: 'completed' })
    .where(eq(schema.tournaments.id, f.tournament.id));
  await p06Post(root.token, 'titles/archive', {
    id: f.game.id,
    version: currentTitle.version,
    reason: 'Archive after competition completion',
  }).expect(200);
});

void test('P06 earlier handle history is paginated without losing independent profile state', async () => {
  const root = await p06Root();
  const player = await account(randomUUID());
  const title = (
    await p06Post(root.token, 'titles/save', p06Title()).expect(200)
  ).body as { id: string };
  let profile = (
    await p06Post(player.token, 'profiles/select', { gameId: title.id }).expect(
      200,
    )
  ).body as { version: number };
  for (let i = 0; i < 22; i++)
    profile = (
      await p06Post(player.token, 'profiles/handle', {
        gameId: title.id,
        version: profile.version,
        handle: `History ${i}`,
      }).expect(200)
    ).body as typeof profile;
  const first = (await p06Get(player.token, `profiles/${title.id}`).expect(200))
    .body as { history: { id: string }[]; hasMore: boolean };
  const next = (
    await p06Get(player.token, `profiles/${title.id}?offset=20`).expect(200)
  ).body as typeof first;
  assert.equal(first.history.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(next.history.length, 3);
  assert.equal(next.hasMore, false);
  assert.equal(
    new Set([...first.history, ...next.history].map((r) => r.id)).size,
    23,
  );
});

const p07Post = (token: string, path: string, body: object) =>
  request(app.getHttpServer())
    .post(`/api/v1/teams/${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
const p07Get = (token: string, path: string) =>
  request(app.getHttpServer())
    .get(`/api/v1/teams/${path}`)
    .set('Authorization', `Bearer ${token}`);
const p08Post = (token: string, path: string, body: object) =>
  request(app.getHttpServer())
    .post(`/api/v1/eligibility/${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
async function p08Root() {
  const root = await staffAccount([
    'admin:access',
    'staff:manage',
    'titles:manage',
    'profiles:confirm',
    'eligibility:manage',
  ]);
  await p05Step(root);
  return root;
}
async function p07Player(...gameIds: string[]) {
  const p = await account(randomUUID());
  const displayName = `Team player ${randomUUID().slice(0, 6)}`;
  await request(app.getHttpServer())
    .post('/api/v1/auth/profile')
    .set('Authorization', `Bearer ${p.token}`)
    .send({ displayName })
    .expect(200);
  for (const gameId of gameIds)
    await p06Post(p.token, 'profiles/select', { gameId }).expect(200);
  return { ...p, displayName };
}
async function p07Game(
  root: Awaited<ReturnType<typeof p08Root>>,
  overrides: object = {},
) {
  return (
    await p06Post(root.token, 'titles/save', {
      ...p06Title(),
      rosterMin: 1,
      rosterMax: 2,
      lineupSize: 1,
      requiredActiveMembers: 1,
      substitutes: 1,
      ...overrides,
    }).expect(200)
  ).body as { id: string; version: number; slug: string; name: string };
}
async function p07Team(
  p: Awaited<ReturnType<typeof p07Player>>,
  gameId: string,
  name = `Squad ${randomUUID().slice(0, 8)}`,
) {
  return (await p07Post(p.token, 'create', { gameId, name }).expect(200))
    .body as { id: string; name: string };
}
async function p07Invite(
  ownerToken: string,
  teamId: string,
  p: Awaited<ReturnType<typeof p07Player>>,
) {
  await p07Post(ownerToken, 'command', {
    action: 'invite',
    teamId,
    email: p.email,
  }).expect(200);
  const [invite] = await database.db
    .select()
    .from(schema.teamInvitations)
    .where(eq(schema.teamInvitations.userId, p.userId));
  return invite;
}
async function p08Competition(
  root: Awaited<ReturnType<typeof p08Root>>,
  owner: Awaited<ReturnType<typeof p07Player>>,
  requirements: object = {},
) {
  const f = await p05Fixture(owner.userId);
  await p06Post(root.token, 'titles/save', {
    ...p06Title(),
    id: f.game.id,
    version: f.game.version,
    slug: f.game.slug,
    name: f.game.name,
    rosterMin: 1,
    rosterMax: 3,
    lineupSize: 1,
    requiredActiveMembers: 1,
    substitutes: 2,
  }).expect(200);
  await p06Post(owner.token, 'profiles/select', { gameId: f.game.id }).expect(
    200,
  );
  await database.db
    .update(schema.tournaments)
    .set({ publishedAt: new Date(), state: 'registration_closed' })
    .where(eq(schema.tournaments.id, f.tournament.id));
  const policy = (
    await p08Post(root.token, 'policies', {
      gameId: f.game.id,
      tournamentId: f.tournament.id,
      expectedRevision: 1,
      requirements: { ...REQUIREMENTS, ...requirements },
      reason: 'Publish measured entry requirements',
    }).expect(200)
  ).body as { id: string; revision: number };
  await database.db
    .update(schema.ruleVersions)
    .set({
      eligibilityPolicyId: policy.id,
      publishedAt: new Date(),
      rules: {
        allowEmergencySubstitutions: true,
        maxEmergencySubstitutions: 2,
      },
    })
    .where(eq(schema.ruleVersions.id, f.rule.id));
  await database.db
    .insert(schema.registryAllocations)
    .values({ teamId: f.team.id, gameId: f.game.id });
  return { ...f, publishedPolicy: policy };
}

void test('P07 team creation serialises active capacity and reserves historical names per title', async () => {
  const root = await p08Root();
  const game = await p07Game(root, { activeTeamCapacity: 1 });
  const a = await p07Player(game.id);
  const b = await p07Player(game.id);
  const create = await Promise.all([
    p07Post(a.token, 'create', { gameId: game.id, name: '  HYPE   Squad  ' }),
    p07Post(b.token, 'create', { gameId: game.id, name: 'Other squad' }),
  ]);
  assert.deepEqual(create.map((r) => r.status).sort(), [200, 409]);
  const index = create.findIndex((r) => r.status === 200);
  const winner = index === 0 ? a : b;
  const loser = index === 0 ? b : a;
  const team = create[index].body as { id: string; name: string };
  const [stored] = await database.db
    .select()
    .from(schema.teams)
    .where(eq(schema.teams.id, team.id));
  assert.equal(stored.normalisedName, stored.name.toLowerCase());
  await p07Post(winner.token, 'command', {
    action: 'rename',
    teamId: team.id,
    name: 'Renamed squad',
    version: stored.version,
    reason: 'Rename while preserving competitive identity',
  }).expect(200);
  await p06Post(root.token, 'titles/save', {
    ...p06Title(),
    id: game.id,
    slug: game.slug,
    name: game.name,
    version: game.version,
    rosterMin: 1,
    rosterMax: 2,
    lineupSize: 1,
    requiredActiveMembers: 1,
    substitutes: 1,
    activeTeamCapacity: 2,
  }).expect(200);
  await p07Post(loser.token, 'create', {
    gameId: game.id,
    name: team.name.toUpperCase(),
  }).expect(409);
  const another = await p07Game(root);
  await p06Post(winner.token, 'profiles/select', { gameId: another.id }).expect(
    200,
  );
  await p07Team(winner, another.id, team.name);
  await p07Post(winner.token, 'create', {
    gameId: game.id,
    name: 'Cannot own two concurrent teams',
  }).expect(409);
  const publicProfile = await request(app.getHttpServer())
    .get(`/api/v1/teams/public/${team.id}`)
    .expect(200);
  assert.ok(JSON.stringify(publicProfile.body).includes('Renamed squad'));
  assert.ok(!JSON.stringify(publicProfile.body).includes(winner.email));
  const allocations = await database.db
    .select()
    .from(schema.registryAllocations)
    .where(eq(schema.registryAllocations.gameId, game.id));
  assert.equal(allocations.length, 1);
});

void test('P07 invitations expire, duplicate requests are safe and the final roster slot cannot overfill', async () => {
  const root = await p08Root();
  const game = await p07Game(root);
  const owner = await p07Player(game.id);
  const a = await p07Player(game.id);
  const b = await p07Player(game.id);
  const c = await p07Player(game.id);
  const team = await p07Team(owner, game.id);
  const old = await p07Invite(owner.token, team.id, a);
  await p07Post(owner.token, 'command', {
    action: 'invite',
    teamId: team.id,
    email: a.email,
  }).expect(200);
  assert.equal(
    (
      await database.db
        .select()
        .from(schema.teamInvitations)
        .where(eq(schema.teamInvitations.userId, a.userId))
    ).length,
    1,
  );
  await database.db
    .update(schema.teamInvitations)
    .set({
      createdAt: new Date(Date.now() - 7200000),
      expiresAt: new Date(Date.now() - 3600000),
    })
    .where(eq(schema.teamInvitations.id, old.id));
  const expired = await p07Post(a.token, 'command', {
    action: 'invite_accept',
    teamId: team.id,
    id: old.id,
  }).expect(200);
  assert.ok(JSON.stringify(expired.body).includes('expired'));
  await p07Post(owner.token, 'command', {
    action: 'invite',
    teamId: team.id,
    email: a.email,
  }).expect(200);
  const [next] = await database.db
    .select()
    .from(schema.teamInvitations)
    .where(
      sql`${schema.teamInvitations.userId}=${a.userId} and ${schema.teamInvitations.state}='pending'`,
    );
  const inviteB = await p07Invite(owner.token, team.id, b);
  await p07Post(c.token, 'command', {
    action: 'invite_accept',
    teamId: team.id,
    id: next.id,
  }).expect(403);
  const accepted = await Promise.all([
    p07Post(a.token, 'command', {
      action: 'invite_accept',
      teamId: team.id,
      id: next.id,
    }),
    p07Post(b.token, 'command', {
      action: 'invite_accept',
      teamId: team.id,
      id: inviteB.id,
    }),
  ]);
  assert.deepEqual(accepted.map((r) => r.status).sort(), [200, 409]);
  await p07Post(c.token, 'command', {
    action: 'request',
    teamId: team.id,
  }).expect(200);
  await p07Post(c.token, 'command', {
    action: 'request',
    teamId: team.id,
  }).expect(200);
  const pending = await database.db
    .select()
    .from(schema.teamJoinRequests)
    .where(eq(schema.teamJoinRequests.userId, c.userId));
  assert.equal(pending.length, 1);
  await p07Post(owner.token, 'command', {
    action: 'request_approve',
    teamId: team.id,
    id: pending[0].id,
  }).expect(409);
  const joined = accepted[0].status === 200 ? a : b;
  await p07Post(owner.token, 'command', {
    action: 'remove',
    teamId: team.id,
    userId: joined.userId,
    reason: 'Replace a departing current member',
  }).expect(200);
  await p07Post(owner.token, 'command', {
    action: 'request_approve',
    teamId: team.id,
    id: pending[0].id,
  }).expect(200);
  const publicTeam = (
    await request(app.getHttpServer())
      .get(`/api/v1/teams/public/${team.id}`)
      .expect(200)
  ).body as { roster: unknown[]; membershipHistory: unknown[] };
  assert.equal(publicTeam.roster.length, 2);
  assert.equal(publicTeam.membershipHistory.length, 1);
});

void test('P07 ownership changes require recipient consent and fresh authentication, preserving membership history', async () => {
  const root = await p08Root();
  const game = await p07Game(root);
  const owner = await p07Player(game.id);
  const candidate = await p07Player(game.id);
  const stranger = await p07Player(game.id);
  const team = await p07Team(owner, game.id);
  const invite = await p07Invite(owner.token, team.id, candidate);
  await p07Post(candidate.token, 'command', {
    action: 'invite_accept',
    teamId: team.id,
    id: invite.id,
  }).expect(200);
  await p07Post(owner.token, 'command', {
    action: 'transfer_propose',
    teamId: team.id,
    userId: candidate.userId,
    reason: 'Offer accepted ownership to current member',
  }).expect(200);
  const [offer] = await database.db
    .select()
    .from(schema.ownershipTransfers)
    .where(eq(schema.ownershipTransfers.teamId, team.id));
  await p07Post(owner.token, 'command', {
    action: 'leave',
    teamId: team.id,
  }).expect(409);
  await p07Post(stranger.token, 'command', {
    action: 'transfer_accept',
    teamId: team.id,
    id: offer.id,
  }).expect(403);
  await database.db
    .update(schema.authSessions)
    .set({ createdAt: new Date(Date.now() - 600000) })
    .where(eq(schema.authSessions.tokenHash, hash(candidate.token)));
  await p07Post(candidate.token, 'command', {
    action: 'transfer_accept',
    teamId: team.id,
    id: offer.id,
  }).expect(403);
  const login = await verified(
    candidate.email,
    candidate.key,
    false,
    randomUUID(),
  );
  const fresh = (await login.finish().expect(200)).body as { token: string };
  await database.db.insert(schema.permissionGrants).values({
    userId: owner.userId,
    teamId: team.id,
    capability: 'team:manage',
    grantedBy: owner.userId,
  });
  await p07Post(fresh.token, 'command', {
    action: 'transfer_accept',
    teamId: team.id,
    id: offer.id,
  }).expect(200);
  const detail = (await p07Get(owner.token, `detail/${team.id}`).expect(200))
    .body as { canManage: boolean; team: { ownerId: string } };
  assert.equal(detail.team.ownerId, candidate.userId);
  assert.equal(detail.canManage, false);
  await p07Post(owner.token, 'command', {
    action: 'rename',
    teamId: team.id,
    name: 'Forbidden edit',
    version: 1,
    reason: 'Former owner no longer manages this team',
  }).expect(403);
  await p07Post(owner.token, 'command', {
    action: 'leave',
    teamId: team.id,
  }).expect(200);
});

void test('P08 preparation admits newcomers, policies are strict/versioned and activity stays title-specific', async () => {
  const root = await p08Root();
  const game = await p07Game(root);
  const other = await p07Game(root);
  const player = await p07Player(game.id, other.id);
  const team = await p07Team(player, game.id);
  const publish = (expectedRevision: number, requirements: object) =>
    p08Post(root.token, 'policies', {
      gameId: game.id,
      expectedRevision,
      requirements,
      reason: 'Publish transparent competitive requirements',
    });
  await publish(0, { ...REQUIREMENTS, staking: 5 }).expect(400);
  await publish(0, { ...REQUIREMENTS, minVerifiedMatches: 1 }).expect(400);
  const prep = (await publish(0, REQUIREMENTS).expect(200)).body as {
    id: string;
    revision: number;
  };
  const ready = (
    await p08Post(player.token, 'evaluate', {
      gameId: game.id,
      teamId: team.id,
    }).expect(200)
  ).body as { allowed: boolean; evaluationId: string };
  assert.equal(ready.allowed, true);
  assert.ok(ready.evaluationId);
  const race = await Promise.all([
    publish(1, {
      ...REQUIREMENTS,
      mode: 'championship',
      minVerifiedMatches: 3,
    }),
    publish(1, {
      ...REQUIREMENTS,
      mode: 'championship',
      minVerifiedMatches: 4,
    }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const latest = (
    await p08Post(player.token, 'preview', {
      gameId: game.id,
      teamId: team.id,
    }).expect(200)
  ).body as {
    allowed: boolean;
    evaluation: { checks: { key: string; met: boolean }[] };
  };
  assert.equal(latest.allowed, false);
  assert.ok(latest.evaluation.checks.some((c) => !c.met));
  const stillPrep = (
    await p08Post(player.token, 'preview', {
      gameId: game.id,
      teamId: team.id,
      policyId: prep.id,
    }).expect(200)
  ).body as { allowed: boolean };
  assert.equal(stillPrep.allowed, true);
  const outsider = await p07Player(game.id);
  await p08Post(outsider.token, 'preview', {
    gameId: game.id,
    teamId: team.id,
  }).expect(403);
  await p08Post(player.token, 'preview', {
    gameId: other.id,
    teamId: team.id,
  }).expect(403);
  await p08Post(player.token, 'policies', {
    gameId: game.id,
    expectedRevision: 2,
    requirements: REQUIREMENTS,
    reason: 'Cannot publish without staff permission',
  }).expect(403);
});

void test('P07 locked rosters require reviewed substitutions and preserve played lineups', async () => {
  const root = await p08Root();
  const owner = await p07Player();
  const f = await p08Competition(root, owner);
  const bench = await p07Player(f.game.id);
  const invite = await p07Invite(owner.token, f.team.id, bench);
  await p07Post(bench.token, 'command', {
    action: 'invite_accept',
    teamId: f.team.id,
    id: invite.id,
  }).expect(200);
  await database.db
    .update(schema.rosterSnapshots)
    .set({ lockedAt: new Date(), revision: 5 })
    .where(eq(schema.rosterSnapshots.id, f.roster.id));
  await database.db
    .update(schema.matches)
    .set({
      state: 'completed',
      startedAt: new Date(Date.now() - 2000),
      endedAt: new Date(),
    })
    .where(eq(schema.matches.id, f.match.id));
  await database.db.insert(schema.matchLineups).values({
    participantId: f.participant.id,
    rosterId: f.roster.id,
    rosterPlayerId: f.player.id,
  });
  const [future] = await database.db
    .insert(schema.matches)
    .values({ tournamentId: f.tournament.id, stageId: f.stage.id, ordinal: 2 })
    .returning();
  const [participant] = await database.db
    .insert(schema.matchParticipants)
    .values({
      matchId: future.id,
      tournamentId: f.tournament.id,
      entryId: f.entry.id,
      rosterId: f.roster.id,
      position: 1,
    })
    .returning();
  await database.db.insert(schema.matchLineups).values({
    participantId: participant.id,
    rosterId: f.roster.id,
    rosterPlayerId: f.player.id,
  });
  await p07Post(bench.token, 'command', {
    action: 'leave',
    teamId: f.team.id,
  }).expect(409);
  const swap = {
    entryId: f.entry.id,
    outUserId: owner.userId,
    inUserId: bench.userId,
    revision: 5,
    reason: 'Reviewed permitted bench replacement',
  };
  await p07Post(owner.token, 'substitute', swap).expect(403);
  const changed = (await p07Post(root.token, 'substitute', swap).expect(200))
    .body as { rosterId: string; revision: number };
  assert.equal(changed.revision, 6);
  const [past] = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.id, f.participant.id));
  const [next] = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.id, participant.id));
  assert.equal(past.rosterId, f.roster.id);
  assert.equal(next.rosterId, changed.rosterId);
  const [oldLineup] = await database.db
    .select()
    .from(schema.matchLineups)
    .where(eq(schema.matchLineups.participantId, past.id));
  assert.equal(oldLineup.rosterPlayerId, f.player.id);
  await p07Post(root.token, 'substitute', swap).expect(409);
  await database.db
    .update(schema.matches)
    .set({ state: 'in_progress', startedAt: new Date() })
    .where(eq(schema.matches.id, future.id));
  await p07Post(root.token, 'substitute', {
    ...swap,
    revision: 6,
    outUserId: bench.userId,
    inUserId: owner.userId,
  }).expect(409);
});

void test('P08 frozen checkpoints preserve accepted entries and require explicit readiness resolution', async () => {
  const root = await p08Root();
  const owner = await p07Player();
  const f = await p08Competition(root, owner, { confirmedHandle: true });
  const check = {
    teamId: f.team.id,
    tournamentId: f.tournament.id,
    ruleVersionId: f.rule.id,
    checkpoint: 'approval',
  };
  const failed = (await p08Post(root.token, 'checkpoint', check).expect(200))
    .body as { allowed: boolean; holds: { id: string }[] };
  assert.equal(failed.allowed, false);
  assert.equal(failed.holds.length, 1);
  const [entry] = await database.db
    .select()
    .from(schema.entries)
    .where(eq(schema.entries.id, f.entry.id));
  assert.equal(entry.releasedAt, null);
  const handle = (
    await p06Post(owner.token, 'profiles/handle', {
      gameId: f.game.id,
      version: 1,
      handle: 'Confirmed competitor',
    }).expect(200)
  ).body as { id: string; version: number };
  await p06Post(root.token, 'review/decision', {
    profileId: handle.id,
    version: handle.version,
    decision: 'confirm',
    reason: 'Confirm internal competition handle',
  }).expect(200);
  const held = (await p08Post(root.token, 'checkpoint', check).expect(200))
    .body as { allowed: boolean; evaluation: { eligible: boolean } };
  assert.equal(held.evaluation.eligible, true);
  assert.equal(held.allowed, false);
  const cases = (
    await p08Post(root.token, 'cases', {
      tournamentId: f.tournament.id,
    }).expect(200)
  ).body as { items: { id: string }[] };
  for (const c of cases.items)
    await p08Post(root.token, 'resolve', {
      id: c.id,
      reason: 'Requirements restored and independently rechecked',
    }).expect(200);
  const passed = (await p08Post(root.token, 'checkpoint', check).expect(200))
    .body as { allowed: boolean };
  assert.equal(passed.allowed, true);
  await p08Post(root.token, 'policies', {
    gameId: f.game.id,
    tournamentId: f.tournament.id,
    expectedRevision: f.publishedPolicy.revision,
    requirements: {
      ...REQUIREMENTS,
      mode: 'championship',
      minVerifiedMatches: 10,
    },
    reason: 'New season requirements cannot rewrite frozen entry rules',
  }).expect(200);
  const frozen = (await p08Post(root.token, 'checkpoint', check).expect(200))
    .body as { allowed: boolean; evaluation: { policyId: string } };
  assert.equal(frozen.allowed, true);
  assert.equal(frozen.evaluation.policyId, f.publishedPolicy.id);
  await p08Post(owner.token, 'checkpoint', check).expect(403);
});

void test('P08 verified activity hooks recheck losses once without manufacturing points from roster churn', async () => {
  const root = await p08Root();
  const owner = await p07Player();
  const f = await p08Competition(root, owner, {
    mode: 'championship',
    minVerifiedMatches: 1,
    minActivityPoints: 2,
    pointsPerMatch: 2,
  });
  // Explicit historical played-match fixture; an unplayed bye is not activity.
  await database.db
    .update(schema.matches)
    .set({
      state: 'completed',
      startedAt: new Date(Date.now() - 120000),
      endedAt: new Date(Date.now() - 60000),
    })
    .where(eq(schema.matches.id, f.match.id));
  await database.db.insert(schema.matchLineups).values({
    participantId: f.participant.id,
    rosterId: f.roster.id,
    rosterPlayerId: f.player.id,
  });
  const [result] = await database.db
    .insert(schema.resultRevisions)
    .values({
      matchId: f.match.id,
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 1,
      state: 'verified',
      enteredBy: root.userId,
      verifiedBy: root.userId,
      verifiedAt: new Date(),
      observationBasis: 'staff_observation',
      reason: 'Verified played match fixture',
    })
    .returning();
  await database.db.insert(schema.resultScores).values({
    resultRevisionId: result.id,
    matchId: f.match.id,
    participantId: f.participant.id,
    outcome: 'win',
    points: '999',
    metrics: {},
  });
  const ready = (
    await p08Post(root.token, 'checkpoint', {
      teamId: f.team.id,
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      checkpoint: 'approval',
    }).expect(200)
  ).body as {
    allowed: boolean;
    evaluation: { members: { checks: { key: string; current: number }[] }[] };
  };
  assert.equal(ready.allowed, true);
  assert.equal(
    ready.evaluation.members[0].checks.find((c) => c.key === 'activity_points')
      ?.current,
    2,
  );
  await database.db
    .update(schema.resultRevisions)
    .set({ state: 'rejected', verifiedBy: null, verifiedAt: null })
    .where(eq(schema.resultRevisions.id, result.id));
  const eligibility = app.get(EligibilityService);
  const key = `native-${randomUUID()}`;
  await database.db.transaction((tx) =>
    eligibility.recordFactsChange(tx, key, {
      matchId: f.match.id,
      gameId: f.game.id,
      reason: 'Verified result was corrected',
    }),
  );
  const [job] = await database.db
    .select()
    .from(schema.backgroundJobs)
    .where(eq(schema.backgroundJobs.dedupeKey, `eligibility:${key}`));
  await eligibility.processFactsChange(job.payload);
  await eligibility.processFactsChange(job.payload);
  const cases = (
    await p08Post(root.token, 'cases', {
      tournamentId: f.tournament.id,
    }).expect(200)
  ).body as { items: { id: string }[] };
  assert.equal(cases.items.length, 1);
  const resolved = (
    await p08Post(root.token, 'resolve', {
      id: cases.items[0].id,
      reason: 'Failed requirements must remain on hold',
    }).expect(200)
  ).body as { state: string };
  assert.equal(resolved.state, 'open');
  const after = (
    await p08Post(root.token, 'checkpoint', {
      teamId: f.team.id,
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      checkpoint: 'approval',
    }).expect(200)
  ).body as { allowed: boolean };
  assert.equal(after.allowed, false);
});

void test('P08 qualifiers, category activity and suspensions use scoped verified evidence', async () => {
  const root = await p08Root();
  const owner = await p07Player();
  const f = await p08Competition(root, owner);
  // Explicit historical played-match fixture; an unplayed bye is not activity.
  await database.db
    .update(schema.matches)
    .set({
      state: 'completed',
      startedAt: new Date(Date.now() - 120000),
      endedAt: new Date(Date.now() - 60000),
    })
    .where(eq(schema.matches.id, f.match.id));
  await database.db.insert(schema.matchLineups).values({
    participantId: f.participant.id,
    rosterId: f.roster.id,
    rosterPlayerId: f.player.id,
  });
  const [result] = await database.db
    .insert(schema.resultRevisions)
    .values({
      matchId: f.match.id,
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 1,
      state: 'verified',
      enteredBy: root.userId,
      verifiedBy: root.userId,
      verifiedAt: new Date(),
      observationBasis: 'staff_observation',
      reason: 'Verified qualification source',
    })
    .returning();
  await database.db.insert(schema.resultScores).values({
    resultRevisionId: result.id,
    matchId: f.match.id,
    participantId: f.participant.id,
    outcome: 'win',
    points: '999',
    metrics: {},
  });
  const publish = (expectedRevision: number, requirements: object) =>
    p08Post(root.token, 'policies', {
      gameId: f.game.id,
      expectedRevision,
      requirements: { ...REQUIREMENTS, mode: 'championship', ...requirements },
      reason: 'Publish scoped activity and qualification policy',
    });
  await publish(0, { minVerifiedMatches: 1, categories: ['official'] }).expect(
    200,
  );
  const official = (
    await p08Post(owner.token, 'preview', { gameId: f.game.id }).expect(200)
  ).body as { allowed: boolean };
  assert.equal(official.allowed, false);
  await publish(1, { minVerifiedMatches: 1, categories: ['community'] }).expect(
    200,
  );
  assert.equal(
    (
      (await p08Post(owner.token, 'preview', { gameId: f.game.id }).expect(200))
        .body as { allowed: boolean }
    ).allowed,
    true,
  );
  await publish(2, {
    qualifierMode: 'qualified',
    qualifierIds: [f.tournament.id],
    categories: ['official'],
  }).expect(400);
  await publish(2, {
    qualifierMode: 'qualified',
    qualifierIds: [f.tournament.id],
  }).expect(200);
  const [standing] = await database.db
    .insert(schema.standingSnapshots)
    .values({
      tournamentId: f.tournament.id,
      ruleVersionId: f.rule.id,
      revision: 1,
      createdBy: root.userId,
      publishedAt: new Date(),
      final: true,
    })
    .returning();
  await database.db.insert(schema.standingRows).values({
    snapshotId: standing.id,
    tournamentId: f.tournament.id,
    entryId: f.entry.id,
    position: 1,
    played: 1,
    progression: 'qualified',
    tiebreakValues: {},
  });
  const preview = () => p08Post(owner.token, 'preview', { gameId: f.game.id });
  assert.equal(
    ((await preview().expect(200)).body as { allowed: boolean }).allowed,
    false,
  );
  await database.db.insert(schema.standingSources).values({
    snapshotId: standing.id,
    tournamentId: f.tournament.id,
    resultRevisionId: result.id,
  });
  await database.db
    .update(schema.rosterSnapshots)
    .set({ lockedAt: new Date() })
    .where(eq(schema.rosterSnapshots.id, f.roster.id));
  assert.equal(
    ((await preview().expect(200)).body as { allowed: boolean }).allowed,
    true,
  );
  const newcomer = await p07Player(f.game.id);
  assert.equal(
    (
      (
        await p08Post(newcomer.token, 'preview', { gameId: f.game.id }).expect(
          200,
        )
      ).body as { allowed: boolean }
    ).allowed,
    false,
  );
  const [suspension] = await database.db
    .insert(schema.suspensions)
    .values({
      userId: owner.userId,
      gameId: f.game.id,
      issuedBy: root.userId,
      startsAt: new Date(Date.now() - 1000),
      reason: 'Scoped competition suspension',
    })
    .returning();
  assert.equal(
    ((await preview().expect(200)).body as { allowed: boolean }).allowed,
    false,
  );
  await database.db
    .update(schema.suspensions)
    .set({
      revokedAt: new Date(),
    })
    .where(eq(schema.suspensions.id, suspension.id));
  assert.equal(
    ((await preview().expect(200)).body as { allowed: boolean }).allowed,
    true,
  );
  await database.db
    .update(schema.resultRevisions)
    .set({ state: 'rejected', verifiedAt: null, verifiedBy: null })
    .where(eq(schema.resultRevisions.id, result.id));
  assert.equal(
    ((await preview().expect(200)).body as { allowed: boolean }).allowed,
    false,
  );
});

void test('P08 checkpoints bind accepted entries to frozen rules and fresh applications to latest rules', async () => {
  const root = await p08Root();
  const owner = await p07Player();
  const f = await p08Competition(root, owner);
  const [nextRule] = await database.db
    .insert(schema.ruleVersions)
    .values({
      ...f.rule,
      id: randomUUID(),
      revision: 2,
      changeReason: 'Publish subsequent rule version',
      publishedAt: new Date(),
      eligibilityPolicyId: f.publishedPolicy.id,
    })
    .returning();
  const check = {
    teamId: f.team.id,
    tournamentId: f.tournament.id,
    ruleVersionId: f.rule.id,
    checkpoint: 'approval',
  };
  await p08Post(root.token, 'checkpoint', {
    ...check,
    ruleVersionId: nextRule.id,
  }).expect(409);
  assert.equal(
    (
      (await p08Post(root.token, 'checkpoint', check).expect(200)).body as {
        allowed: boolean;
      }
    ).allowed,
    true,
  );
  await p08Post(root.token, 'checkpoint', {
    ...check,
    checkpoint: 'roster_lock',
  }).expect(200);
  await p08Post(root.token, 'checkpoint', {
    ...check,
    checkpoint: 'competition_start',
  }).expect(409);
  await database.db
    .update(schema.rosterSnapshots)
    .set({ lockedAt: new Date() })
    .where(eq(schema.rosterSnapshots.id, f.roster.id));
  await p08Post(root.token, 'checkpoint', {
    ...check,
    checkpoint: 'competition_start',
  }).expect(200);
  const player = await p07Player(f.game.id);
  const team = await p07Team(player, f.game.id);
  const application = { ...check, teamId: team.id, checkpoint: 'application' };
  await p08Post(player.token, 'checkpoint', application).expect(409);
  assert.equal(
    (
      (
        await p08Post(player.token, 'checkpoint', {
          ...application,
          ruleVersionId: nextRule.id,
        }).expect(200)
      ).body as { allowed: boolean }
    ).allowed,
    true,
  );
});

function p09Post(token: string, path: string, body: object) {
  return request(app.getHttpServer())
    .post(`/api/v1/competitions/${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}
async function p09Setup(
  format = 'single_elimination',
  rules: Record<string, unknown> = {},
  category: 'community' | 'official' = 'community',
) {
  const root = await p08Root();
  await request(app.getHttpServer())
    .post('/api/v1/auth/profile')
    .set('Authorization', `Bearer ${root.token}`)
    .send({ displayName: 'Event administrator' })
    .expect(200);
  const game = await p07Game(root);
  const policy = (
    await p08Post(root.token, 'policies', {
      gameId: game.id,
      expectedRevision: 0,
      requirements: REQUIREMENTS,
      reason: 'Open preparation events to new teams',
    }).expect(200)
  ).body as { id: string };
  const players = await Promise.all([
    p07Player(game.id),
    p07Player(game.id),
    p07Player(game.id),
  ]);
  const teams = [] as { id: string }[];
  for (const p of players) teams.push(await p07Team(p, game.id));
  const seasonId =
    category === 'official'
      ? (
          (
            await p09Post(root.token, 'season', {
              gameId: game.id,
              name: `Official season ${randomUUID()}`,
              startsAt: new Date(Date.now() + 7200000).toISOString(),
              endsAt: new Date(Date.now() + 604800000).toISOString(),
              reason: 'Create an independent official competitive season',
            }).expect(200)
          ).body as { id: string }
        ).id
      : undefined;
  const input = {
    gameId: game.id,
    category,
    ...(seasonId ? { seasonId } : {}),
    name: 'Admission rehearsal',
    description: 'Audited independent tournament',
    capacity: 2,
    registrationOpensAt: new Date(Date.now() - 60000).toISOString(),
    registrationClosesAt: new Date(Date.now() + 3600000).toISOString(),
    participantLockAt: new Date(Date.now() + 7200000).toISOString(),
    startsAt: new Date(Date.now() + 10800000).toISOString(),
    policyId: policy.id,
    format,
    rosterMin: 1,
    rosterMax: 2,
    lineupSize: 1,
    rules,
    reason: 'Configure a moderated preparation event',
  };
  const event = (
    await p09Post(
      category === 'official' ? root.token : players[0].token,
      'save',
      input,
    ).expect(200)
  ).body as { id: string; version: number };
  return { root, game, policy, players, teams, input, event };
}
void test('P09 drafts require moderation and preserve title/category/policy authority', async () => {
  const f = await p09Setup();
  await request(app.getHttpServer())
    .get(`/api/v1/competitions/public/${f.event.id}`)
    .expect(404);
  await p09Post(f.players[0].token, 'transition', {
    id: f.event.id,
    version: f.event.version,
    action: 'publish',
    reason: 'A creator cannot self approve publication',
  }).expect(403);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: f.event.version,
    action: 'publish',
    reason: 'Platform approves the reviewed competition',
  }).expect(200);
  const detail = (
    await request(app.getHttpServer())
      .get(`/api/v1/competitions/public/${f.event.id}`)
      .expect(200)
  ).body as {
    event: { category: string };
    rules: { eligibilityPolicyId: string };
  };
  assert.equal(detail.event.category, 'community');
  assert.equal(detail.rules.eligibilityPolicyId, f.policy.id);
  await p09Post(f.root.token, 'save', {
    ...f.input,
    id: f.event.id,
    version: 2,
    category: 'official',
  }).expect(409);
  await p09Post(f.players[1].token, 'save', {
    ...f.input,
    category: 'official',
  }).expect(403);
  await p09Post(f.root.token, 'save', {
    ...f.input,
    rules: { staking: 3 },
  }).expect(400);
});
void test('P10 concurrent approvals, owner withdrawal and waiting offers preserve capacity', async () => {
  const f = await p09Setup();
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 1,
    action: 'publish',
    reason: 'Moderate and publish competitive rules',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 2,
    action: 'open',
    reason: 'Open timely team applications',
  }).expect(200);
  const apps = [] as { id: string }[];
  for (let index = 0; index < 3; index++) {
    apps.push(
      (
        await p09Post(f.players[index].token, 'apply', {
          id: f.event.id,
          teamId: f.teams[index].id,
          rosterUserIds: [f.players[index].userId],
        }).expect(200)
      ).body as { id: string },
    );
  }
  await p09Post(f.players[0].token, 'apply', {
    id: f.event.id,
    teamId: f.teams[0].id,
    rosterUserIds: [f.players[0].userId],
  }).expect(409);
  const decisions = await Promise.all(
    apps.map((a) =>
      p09Post(f.root.token, 'admission', {
        id: f.event.id,
        applicationId: a.id,
        action: 'accept',
        reason: 'Approve a qualifying timely application',
      }),
    ),
  );
  assert.deepEqual(decisions.map((d) => d.status).sort(), [200, 200, 409]);
  const waiting = decisions.findIndex((d) => d.status === 409),
    departing = decisions.findIndex((d) => d.status === 200);
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: apps[waiting].id,
    action: 'waitlist',
    reason: 'Place the eligible team on the waiting list',
  }).expect(200);
  await p09Post(f.players[departing].token, 'admission', {
    id: f.event.id,
    applicationId: apps[departing].id,
    action: 'withdraw',
    reason: 'Captain withdraws before participant lock',
  }).expect(200);
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: apps[waiting].id,
    action: 'offer',
    reason: 'Offer the first waiting team the released place',
  }).expect(200);
  const [offer] = await database.db
    .select()
    .from(schema.waitingListOffers)
    .where(eq(schema.waitingListOffers.tournamentId, f.event.id));
  await p09Post(f.players[waiting].token, 'admission', {
    id: f.event.id,
    offerId: offer.id,
    action: 'offer_accept',
    reason: 'Captain accepts the reviewed replacement offer',
  }).expect(200);
  const entries = await database.db
    .select()
    .from(schema.entries)
    .where(
      sql`${schema.entries.tournamentId}=${f.event.id} and ${schema.entries.releasedAt} is null`,
    );
  assert.equal(entries.length, 2);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 3,
    action: 'close',
    reason: 'Close and prepare participant roster lock',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 4,
    action: 'lock',
    reason: 'Lock the freshly verified accepted rosters',
  }).expect(200);
  await p09Post(f.players[waiting].token, 'admission', {
    id: f.event.id,
    applicationId: apps[waiting].id,
    action: 'withdraw',
    reason: 'Cannot silently remove a locked participant',
  }).expect(409);
});

void test('P10 expired offers release reservations and closing deadlines still permit timely review', async () => {
  const f = await p09Setup();
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 1,
    action: 'publish',
    reason: 'Approve moderated preparation competition',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 2,
    action: 'open',
    reason: 'Open verified team application window',
  }).expect(200);
  const apps = [] as { id: string }[];
  for (let j = 0; j < 3; j++)
    apps.push(
      (
        await p09Post(f.players[j].token, 'apply', {
          id: f.event.id,
          teamId: f.teams[j].id,
          rosterUserIds: [f.players[j].userId],
        }).expect(200)
      ).body as { id: string },
    );
  await database.db
    .update(schema.tournaments)
    .set({ registrationClosesAt: new Date(Date.now() - 1000) })
    .where(eq(schema.tournaments.id, f.event.id));
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: apps[0].id,
    action: 'accept',
    reason: 'Review a timely application after closing',
  }).expect(200);
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: apps[1].id,
    action: 'waitlist',
    reason: 'Record a FIFO waiting team decision',
  }).expect(200);
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: apps[1].id,
    action: 'offer',
    reason: 'Approve the earliest waiting team replacement',
  }).expect(200);
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: apps[2].id,
    action: 'accept',
    reason: 'Outstanding offer reserves the last place',
  }).expect(409);
  const [offer] = await database.db
    .select()
    .from(schema.waitingListOffers)
    .where(eq(schema.waitingListOffers.tournamentId, f.event.id));
  await database.db
    .update(schema.waitingListOffers)
    .set({
      offeredAt: new Date(Date.now() - 7200000),
      expiresAt: new Date(Date.now() - 3600000),
    })
    .where(eq(schema.waitingListOffers.id, offer.id));
  await app.get(CompetitionsService).expireOffers();
  await app.get(CompetitionsService).expireOffers();
  const [expired] = await database.db
    .select()
    .from(schema.waitingListOffers)
    .where(eq(schema.waitingListOffers.id, offer.id));
  assert.equal(expired.state, 'expired');
  await p09Post(f.players[1].token, 'admission', {
    id: f.event.id,
    offerId: offer.id,
    action: 'offer_accept',
    reason: 'Expired offers cannot be consumed',
  }).expect(409);
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: apps[2].id,
    action: 'accept',
    reason: 'Expired reservation releases the last slot',
  }).expect(200);
  const notifications = await database.db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.dedupeKey, `offer-expired:${offer.id}`));
  assert.equal(notifications.length, 1);
});

void test('P10 owner status and organiser queues return safe serialisable records', async () => {
  const f = await p09Setup();
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 1,
    action: 'publish',
    reason: 'Publish safe admission projection rehearsal',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 2,
    action: 'open',
    reason: 'Open application status rehearsal',
  }).expect(200);
  await p09Post(f.players[0].token, 'apply', {
    id: f.event.id,
    teamId: f.teams[0].id,
    rosterUserIds: [f.players[0].userId],
  }).expect(200);
  const status = await request(app.getHttpServer())
    .get(`/api/v1/competitions/mine/${f.event.id}`)
    .set('Authorization', `Bearer ${f.players[0].token}`)
    .expect(200);
  assert.equal((status.body as { items: unknown[] }).items.length, 1);
  await request(app.getHttpServer())
    .get(`/api/v1/competitions/queue/${f.event.id}`)
    .set('Authorization', `Bearer ${f.root.token}`)
    .expect(200);
  await request(app.getHttpServer())
    .get(`/api/v1/competitions/queue/${f.event.id}`)
    .set('Authorization', `Bearer ${f.players[1].token}`)
    .expect(403);
});

function p11Post(token: string, path: string, body: object) {
  return request(app.getHttpServer())
    .post(`/api/v1/operations/${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}
async function p11Setup(
  format = 'single_elimination',
  rules: Record<string, unknown> = {},
  category: 'community' | 'official' = 'community',
) {
  const f = await p09Setup(format, rules, category);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 1,
    action: 'publish',
    reason: 'Approve reviewed knockout event rules',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 2,
    action: 'adjust',
    capacity: 4,
    reason: 'Allow three accepted teams for a bye rehearsal',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 3,
    action: 'open',
    reason: 'Open team applications for draw rehearsal',
  }).expect(200);
  for (let j = 0; j < 3; j++) {
    const a = (
      await p09Post(f.players[j].token, 'apply', {
        id: f.event.id,
        teamId: f.teams[j].id,
        rosterUserIds: [f.players[j].userId],
      }).expect(200)
    ).body as { id: string };
    await p09Post(f.root.token, 'admission', {
      id: f.event.id,
      applicationId: a.id,
      action: 'accept',
      reason: 'Admit reviewed competitive team',
    }).expect(200);
  }
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 4,
    action: 'close',
    reason: 'Close applications before reviewing draw',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 5,
    action: 'lock',
    reason: 'Lock accepted competition participants',
  }).expect(200);
  return f;
}
void test('P11 recorded draw revisions validate stale edits and preserve published match identities', async () => {
  const f = await p11Setup();
  await p11Post(f.players[0].token, 'draft', {
    tournamentId: f.event.id,
    method: 'random',
    order: [],
    revision: 0,
    reason: 'Ordinary team owner cannot alter placements',
  }).expect(403);
  const draft = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare recorded random draw for staff review',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'draft', {
    tournamentId: f.event.id,
    method: 'random',
    order: [],
    revision: 0,
    reason: 'Reject stale concurrent draw replacement',
  }).expect(409);
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: draft.id,
    revision: draft.revision,
    reason: 'Publish reviewed accepted-team placements',
  }).expect(200);
  const matches = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id));
  assert.equal(matches.length, 3);
  const participants = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.tournamentId, f.event.id));
  assert.equal(participants.length, 3);
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: draft.id,
    revision: draft.revision,
    reason: 'Repeated publication cannot duplicate matches',
  }).expect(409);
  const ownQueue = await request(app.getHttpServer())
    .get('/api/v1/operations/mine')
    .set('Authorization', `Bearer ${f.players[0].token}`)
    .expect(200);
  assert.equal((ownQueue.body as { items: unknown[] }).items.length, 1);
  const publicSchedule = await request(app.getHttpServer())
    .get(`/api/v1/operations/public/${f.event.id}`)
    .expect(200);
  assert.ok(
    !JSON.stringify(publicSchedule.body).includes('encryptedRoomDetails'),
  );
});
void test('P12 concurrent production schedules, private room access and attendance guards use current authority', async () => {
  const f = await p11Setup();
  const d = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare operational rehearsal draw',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: d.id,
    revision: d.revision,
    reason: 'Publish staff-reviewed match placements',
  }).expect(200);
  const matches = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id))
    .orderBy(schema.matches.ordinal);
  const start = new Date(Date.now() + 14400000).toISOString();
  const schedule = (matchId: string) =>
    p11Post(f.root.token, 'schedule', {
      matchId,
      version: 1,
      startsAt: start,
      durationMinutes: 30,
      preparationMinutes: 10,
      resource: 'Desk A',
      reason: 'Schedule a staffed production slot',
    });
  const race = await Promise.all([
    schedule(matches[0].id),
    schedule(matches[1].id),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const scheduled = matches[race[0].status === 200 ? 0 : 1];
  const [scheduledParticipant] = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, scheduled.id));
  const [extra] = await database.db
    .insert(schema.matches)
    .values({
      tournamentId: f.event.id,
      stageId: scheduled.stageId,
      ordinal: 99,
    })
    .returning();
  await database.db.insert(schema.matchParticipants).values({
    matchId: extra.id,
    tournamentId: f.event.id,
    entryId: scheduledParticipant.entryId,
    rosterId: scheduledParticipant.rosterId,
    position: 1,
  });
  await p11Post(f.root.token, 'schedule', {
    matchId: extra.id,
    version: 1,
    startsAt: start,
    durationMinutes: 30,
    preparationMinutes: 0,
    resource: 'Other desk',
    reason: 'The same team cannot play overlapping matches',
  }).expect(409);
  process.env.MATCH_ROOM_KEY = 'a'.repeat(64);
  await p11Post(f.root.token, 'command', {
    matchId: scheduled.id,
    version: 2,
    action: 'details',
    room: 'PRIVATE-ROOM-ONLY',
    notes: 'Observe externally, do not expose capture secrets',
    reason: 'Distribute manually arranged private room details',
  }).expect(200);
  const [ops] = await database.db
    .select()
    .from(schema.matchOperations)
    .where(eq(schema.matchOperations.matchId, scheduled.id));
  assert.ok(
    ops.encryptedRoomDetails &&
      !ops.encryptedRoomDetails.includes('PRIVATE-ROOM-ONLY'),
  );
  const [participant] = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, scheduled.id));
  const [entry] = await database.db
    .select()
    .from(schema.entries)
    .where(eq(schema.entries.id, participant.entryId));
  const index = f.teams.findIndex((t) => t.id === entry.teamId);
  const member = await request(app.getHttpServer())
    .get(`/api/v1/operations/match/${scheduled.id}`)
    .set('Authorization', `Bearer ${f.players[index].token}`)
    .expect(200);
  assert.equal((member.body as { room: string }).room, 'PRIVATE-ROOM-ONLY');
  const outsider = await p07Player(f.game.id);
  await request(app.getHttpServer())
    .get(`/api/v1/operations/match/${scheduled.id}`)
    .set('Authorization', `Bearer ${outsider.token}`)
    .expect(403);
  await p11Post(f.root.token, 'command', {
    matchId: scheduled.id,
    version: 3,
    action: 'start',
    reason: 'Future matches cannot be started early',
  }).expect(409);
  await p11Post(f.root.token, 'command', {
    matchId: scheduled.id,
    version: 3,
    action: 'attendance',
    participantId: participant.id,
    attendance: 'present',
    reason: 'Host confirms locked participant attendance',
  }).expect(200);
  await p11Post(f.root.token, 'command', {
    matchId: scheduled.id,
    version: 3,
    action: 'cancel',
    reason: 'Stale operator cannot overwrite attendance',
  }).expect(409);
  const pub = await request(app.getHttpServer())
    .get(`/api/v1/operations/public/${f.event.id}`)
    .expect(200);
  assert.ok(!JSON.stringify(pub.body).includes('PRIVATE-ROOM-ONLY'));
});

void test('P12 attended staffed match start and end do not create an official result', async () => {
  const f = await p11Setup();
  const d = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare attended match rehearsal',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: d.id,
    revision: d.revision,
    reason: 'Publish attended match rehearsal',
  }).expect(200);
  const candidates = await database.db.execute<{ id: string }>(
    sql`select m.id from matches m join match_participants p on p.match_id=m.id where m.tournament_id=${f.event.id} group by m.id having count(*)=2`,
  );
  const matchId = candidates.rows[0].id;
  const now = Date.now();
  await database.db
    .update(schema.tournaments)
    .set({
      registrationOpensAt: new Date(now - 14400000),
      registrationClosesAt: new Date(now - 10800000),
      participantLockAt: new Date(now - 7200000),
      startsAt: new Date(now - 3600000),
    })
    .where(eq(schema.tournaments.id, f.event.id));
  await p11Post(f.root.token, 'schedule', {
    matchId,
    version: 1,
    startsAt: new Date(now - 600000).toISOString(),
    durationMinutes: 30,
    preparationMinutes: 0,
    resource: 'Live desk',
    reason: 'Schedule a due attended match',
  }).expect(200);
  const participants = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, matchId));
  await p11Post(f.root.token, 'command', {
    matchId,
    version: 2,
    action: 'attendance',
    participantId: participants[0].id,
    attendance: 'absent',
    reason: 'Host records an absent participant after grace',
  }).expect(200);
  const forfeited = await p11Post(f.root.token, 'command', {
    matchId,
    version: 3,
    action: 'forfeit',
    reason: 'Provisional forfeit requires independent scoring review',
  }).expect(200);
  assert.equal((forfeited.body as { state: string }).state, 'under_review');
  await p11Post(f.root.token, 'schedule', {
    matchId,
    version: 4,
    startsAt: new Date(now - 600000).toISOString(),
    durationMinutes: 30,
    preparationMinutes: 0,
    resource: 'Live desk',
    reason: 'Reviewed no-show remedy permits a replay',
  }).expect(200);
  let version = 5;
  for (const p of participants) {
    await p11Post(f.root.token, 'command', {
      matchId,
      version,
      action: 'attendance',
      participantId: p.id,
      attendance: 'present',
      reason: 'Host checks recorded player attendance',
    }).expect(200);
    version++;
  }
  await database.db.insert(schema.matchStaff).values(
    ['host', 'audit'].map((capability) => ({
      matchId,
      userId: f.root.userId,
      capability,
      assignedBy: f.root.userId,
    })),
  );
  await p11Post(f.root.token, 'command', {
    matchId,
    version,
    action: 'start',
    reason: 'Start due match with checked attendance and audit coverage',
  }).expect(200);
  version++;
  await p11Post(f.root.token, 'command', {
    matchId,
    version,
    action: 'interrupt',
    reason: 'Observation interrupted; put play under review',
  }).expect(200);
  version++;
  await p11Post(f.root.token, 'schedule', {
    matchId,
    version,
    startsAt: new Date(now - 300000).toISOString(),
    durationMinutes: 30,
    preparationMinutes: 0,
    resource: 'Live desk',
    reason: 'Reviewed replay after interrupted observation',
  }).expect(200);
  const [history] = await database.db
    .select()
    .from(schema.scheduleChanges)
    .where(eq(schema.scheduleChanges.matchId, matchId))
    .orderBy(sql`${schema.scheduleChanges.createdAt} desc`);
  assert.ok(history.previousSchedule.actualStart);
  version++;
  for (const p of participants) {
    await p11Post(f.root.token, 'command', {
      matchId,
      version,
      action: 'attendance',
      participantId: p.id,
      attendance: 'present',
      reason: 'Reconfirm participants for reviewed replay',
    }).expect(200);
    version++;
  }
  await p11Post(f.root.token, 'command', {
    matchId,
    version,
    action: 'start',
    reason: 'Start reviewed replay with fresh attendance',
  }).expect(200);
  version++;
  await p11Post(f.root.token, 'command', {
    matchId,
    version,
    action: 'end',
    reason: 'Observation ended and scores await independent review',
  }).expect(200);
  const [ended] = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.id, matchId));
  assert.equal(ended.state, 'awaiting_results');
  assert.ok(ended.startedAt && ended.endedAt);
  const results = await database.db
    .select()
    .from(schema.resultRevisions)
    .where(eq(schema.resultRevisions.matchId, matchId));
  assert.equal(results.length, 0);
});

function p15Post(token: string, path: string, body: object) {
  return request(app.getHttpServer())
    .post(`/api/v1/reviews/${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}
function p16Post(token: string, path: string, body: object) {
  return request(app.getHttpServer())
    .post(`/api/v1/broadcast/${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}
async function p15Setup() {
  const f = await p11Setup();
  const draw = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare result review rehearsal draw',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: draw.id,
    revision: draw.revision,
    reason: 'Publish result review rehearsal draw',
  }).expect(200);
  const matches = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id))
    .orderBy(schema.matches.ordinal);
  const participants = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.tournamentId, f.event.id));
  const match = matches.find(
    (m) => participants.filter((p) => p.matchId === m.id).length === 2,
  )!;
  const people = participants.filter((p) => p.matchId === match.id);
  const [entry] = await database.db
    .select()
    .from(schema.entries)
    .where(eq(schema.entries.id, people[0].entryId));
  const owner = f.players[f.teams.findIndex((t) => t.id === entry.teamId)];
  const reviewer = await p08Root();
  await database.db.insert(schema.matchStaff).values([
    {
      matchId: match.id,
      userId: reviewer.userId,
      capability: 'resolve_dispute',
      assignedBy: f.root.userId,
    },
    {
      matchId: match.id,
      userId: f.root.userId,
      capability: 'audit',
      assignedBy: f.root.userId,
    },
  ]);
  const [stage] = await database.db
    .select()
    .from(schema.stages)
    .where(eq(schema.stages.id, match.stageId));
  // P13 producer is not delivered: this is explicit verified historical fixture data.
  const [result] = await database.db
    .insert(schema.resultRevisions)
    .values({
      matchId: match.id,
      tournamentId: f.event.id,
      ruleVersionId: stage.ruleVersionId,
      revision: 1,
      state: 'verified',
      enteredBy: f.root.userId,
      verifiedBy: reviewer.userId,
      verifiedAt: new Date(),
      observationBasis: 'historical_staff_observation',
      reason: 'Verified source fixture for review consumer tests',
    })
    .returning();
  await database.db.insert(schema.resultScores).values(
    people.map((p, index) => ({
      resultRevisionId: result.id,
      matchId: match.id,
      participantId: p.id,
      outcome: index ? 'loss' : 'win',
      placement: index + 1,
      score: index ? '0' : '1',
      metrics: {},
    })),
  );
  await database.db
    .update(schema.matches)
    .set({ state: 'completed' })
    .where(eq(schema.matches.id, match.id));
  return { ...f, match, people, owner, teamId: entry.teamId, reviewer, result };
}
void test('P15 scoped appeals enforce deadlines, hold starts, reject stale rulings and restore only unchanged state', async () => {
  const f = await p15Setup();
  await p15Post(
    f.players[f.players.indexOf(f.owner) === 0 ? 1 : 0].token,
    'appeal',
    {
      matchId: f.match.id,
      teamId: f.teamId,
      reason: 'An unrelated owner cannot appeal this result',
    },
  ).expect(403);
  const c = (
    await p15Post(f.owner.token, 'appeal', {
      matchId: f.match.id,
      teamId: f.teamId,
      reason: 'Review the observed final placement',
    }).expect(200)
  ).body as { id: string; version: number };
  await p15Post(f.owner.token, 'claim', {
    id: c.id,
    version: c.version,
    reason: 'A team owner cannot review own result',
  }).expect(403);
  await p15Post(f.reviewer.token, 'claim', {
    id: c.id,
    version: 1,
    reason: 'Independent reviewer accepts the case',
  }).expect(200);
  const [heldStage] = await database.db
    .select()
    .from(schema.stages)
    .where(eq(schema.stages.id, f.match.stageId));
  assert.equal(heldStage.state, 'paused');
  const other = (
    await database.db
      .select()
      .from(schema.matches)
      .where(eq(schema.matches.stageId, f.match.stageId))
  ).find((m) => m.id !== f.match.id)!;
  await p11Post(f.root.token, 'schedule', {
    matchId: other.id,
    version: other.version,
    startsAt: new Date(Date.now() + 14400000).toISOString(),
    durationMinutes: 30,
    preparationMinutes: 0,
    resource: 'Review desk',
    reason: 'Held stage must block schedule changes',
  }).expect(409);
  const impact = (
    await request(app.getHttpServer())
      .get(`/api/v1/reviews/impact/${c.id}`)
      .set('Authorization', `Bearer ${f.reviewer.token}`)
      .expect(200)
  ).body as { fingerprint: string };
  await p15Post(f.reviewer.token, 'rule', {
    id: c.id,
    version: 2,
    fingerprint: '0'.repeat(64),
    decision: 'uphold',
    reason: 'Stale impact cannot authorise a ruling',
  }).expect(409);
  await p15Post(f.reviewer.token, 'rule', {
    id: c.id,
    version: 2,
    fingerprint: impact.fingerprint,
    decision: 'uphold',
    reason: 'Observation confirms the original result',
  }).expect(200);
  const [stage] = await database.db
    .select()
    .from(schema.stages)
    .where(eq(schema.stages.id, f.match.stageId));
  assert.equal(stage.state, 'published');
  const visible = (
    await request(app.getHttpServer())
      .get(`/api/v1/reviews/match/${f.match.id}`)
      .set('Authorization', `Bearer ${f.owner.token}`)
      .expect(200)
  ).body as {
    items: { rulings: { decision: string; reason: string }[] }[];
    viewExpiresAt: string;
  };
  assert.equal(visible.items[0].rulings[0].decision, 'uphold');
  assert.ok(visible.items[0].rulings[0].reason.length > 8);
  assert.ok(+new Date(visible.viewExpiresAt) > Date.now());
  const unrelated = (
    await request(app.getHttpServer())
      .get(`/api/v1/reviews/match/${other.id}`)
      .set('Authorization', `Bearer ${f.owner.token}`)
      .expect(200)
  ).body as { items: unknown[] };
  assert.equal(unrelated.items.length, 0);

  const [unchanged] = await database.db
    .select()
    .from(schema.resultRevisions)
    .where(eq(schema.resultRevisions.id, f.result.id));
  assert.equal(unchanged.state, 'verified');
  await database.db
    .update(schema.resultRevisions)
    .set({ verifiedAt: new Date(Date.now() - 31 * 60000) })
    .where(eq(schema.resultRevisions.id, f.result.id));
  await p15Post(f.owner.token, 'appeal', {
    matchId: f.match.id,
    teamId: f.teamId,
    reason: 'Late team appeals must follow frozen policy',
  }).expect(409);
});
void test('P15 corrections preserve verified history, invalidate impact fingerprints and retain played descendants', async () => {
  const f = await p15Setup();
  const c = (
    await p15Post(f.owner.token, 'appeal', {
      matchId: f.match.id,
      teamId: f.teamId,
      reason: 'Audit inconsistent recorded score placement',
    }).expect(200)
  ).body as { id: string };
  const child = (
    await database.db
      .select()
      .from(schema.matches)
      .where(eq(schema.matches.stageId, f.match.stageId))
  ).find((m) => m.ordinal === 3)!;
  await database.db
    .update(schema.matches)
    .set({ state: 'in_progress', startedAt: new Date() })
    .where(eq(schema.matches.id, child.id));
  await p15Post(f.reviewer.token, 'claim', {
    id: c.id,
    version: 1,
    reason: 'Independent reviewer holds affected progression',
  }).expect(200);
  const impact = (
    await request(app.getHttpServer())
      .get(`/api/v1/reviews/impact/${c.id}`)
      .set('Authorization', `Bearer ${f.reviewer.token}`)
      .expect(200)
  ).body as { fingerprint: string; requiresExplicitRuling: boolean };
  assert.equal(impact.requiresExplicitRuling, true);
  const scores = f.people.map((p, index) => ({
    participantId: p.id,
    placement: index + 1,
    score: index ? '1' : '0',
    outcome: index ? 'win' : 'loss',
  }));
  await p15Post(f.owner.token, 'draft', {
    id: c.id,
    version: 2,
    sourceResultId: f.result.id,
    scores,
    observation: 'Team owner is not an assigned auditor',
    reason: 'Reject player-supplied official scores',
  }).expect(403);
  const draft = (
    await p15Post(f.root.token, 'draft', {
      id: c.id,
      version: 2,
      sourceResultId: f.result.id,
      scores,
      observation: 'Staff observation supports a revised score',
      reason: 'Record reviewed correction without publication',
    }).expect(200)
  ).body as { resultId: string; officialSourceUnchanged: boolean };
  assert.equal(draft.officialSourceUnchanged, true);
  await p15Post(f.reviewer.token, 'rule', {
    id: c.id,
    version: 2,
    fingerprint: impact.fingerprint,
    decision: 'uphold',
    reason: 'Draft changed impact and requires a fresh preview',
  }).expect(409);
  await p15Post(f.root.token, 'discard', {
    id: c.id,
    version: 2,
    resultId: draft.resultId,
    reason: 'Independent recheck retains the original observation',
  }).expect(200);
  const [source] = await database.db
    .select()
    .from(schema.resultRevisions)
    .where(eq(schema.resultRevisions.id, f.result.id));
  assert.equal(source.state, 'verified');
  const [played] = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.id, child.id));
  assert.equal(played.state, 'in_progress');
  assert.ok(played.startedAt);
  const fresh = (
    await request(app.getHttpServer())
      .get(`/api/v1/reviews/impact/${c.id}`)
      .set('Authorization', `Bearer ${f.reviewer.token}`)
      .expect(200)
  ).body as { fingerprint: string };
  await p15Post(f.reviewer.token, 'rule', {
    id: c.id,
    version: 2,
    fingerprint: fresh.fingerprint,
    decision: 'correction_required',
    reason: 'Escalate explicit downstream handling and corrected verification',
  }).expect(200);
  const [review] = await database.db
    .select()
    .from(schema.disputes)
    .where(eq(schema.disputes.id, c.id));
  assert.equal(review.state, 'escalated');
});
void test('P16 scoped SDK credentials, server-observed readiness, durable revocation and replacement preserve match state', async () => {
  const f = await p11Setup();
  const draw = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare screen broadcast rehearsal',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: draw.id,
    revision: draw.revision,
    reason: 'Publish broadcast match identities',
  }).expect(200);
  const matches = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id));
  await database.db.insert(schema.matchStaff).values(
    matches.map((m) => ({
      matchId: m.id,
      userId: f.root.userId,
      capability: 'broadcast',
      assignedBy: f.root.userId,
    })),
  );
  await p16Post(f.players[0].token, 'begin', {
    matchId: matches[0].id,
    reason: 'An ordinary player cannot broadcast',
  }).expect(403);
  const begins = await Promise.all(
    matches.map((m) =>
      p16Post(f.root.token, 'begin', {
        matchId: m.id,
        reason: 'Staff approved preview for test transport boundary',
      }),
    ),
  );
  assert.deepEqual(begins.map((r) => r.status).sort(), [200, 200, 409]);
  const i = begins.findIndex((r) => r.status === 200);
  const session = begins[i].body as { sessionId: string; version: number };
  const credentials = (
    await p16Post(f.root.token, 'credentials', {
      sessionId: session.sessionId,
    }).expect(200)
  ).body as { url: string; token: string };
  const verifier = new TokenVerifier(
    process.env.LIVEKIT_API_KEY!,
    process.env.LIVEKIT_API_SECRET!,
  );
  const claims = await verifier.verify(credentials.token);
  assert.equal(claims.video?.canPublish, true);
  assert.equal(claims.video?.canSubscribe, false);
  assert.equal(claims.video?.canPublishData, false);
  assert.deepEqual(claims.video?.canPublishSources, [
    'screen_share',
    'screen_share_audio',
  ]);
  broadcastProvider.ready = false;
  await p16Post(f.root.token, 'command', {
    sessionId: session.sessionId,
    version: session.version,
    action: 'live',
    reason: 'Readiness must come from observed transport tracks',
  }).expect(409);
  broadcastProvider.ready = true;
  await p16Post(f.root.token, 'command', {
    sessionId: session.sessionId,
    version: session.version,
    action: 'live',
    reason: 'Staff confirms the approved screen track',
  }).expect(200);
  const playback = (
    await request(app.getHttpServer())
      .post('/api/v1/broadcast/playback')
      .send({ matchId: matches[i].id })
      .expect(200)
  ).body as { token: string };
  const viewer = await verifier.verify(playback.token);
  assert.equal(viewer.video?.canPublish, false);
  assert.equal(viewer.video?.canSubscribe, true);
  assert.equal(viewer.video?.room, claims.video?.room);
  assert.equal(viewer.video?.hidden, true);
  const body = JSON.stringify({
    event: 'track_unpublished',
    id: randomUUID(),
    createdAt: String(Math.floor(Date.now() / 1000)),
    room: { name: claims.video?.room },
    participant: { identity: 'publisher' },
    track: { source: 'SCREEN_SHARE' },
  });
  const signed = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    { ttl: 60 },
  );
  signed.sha256 = createHash('sha256').update(body).digest('base64');
  const signature = await signed.toJwt();
  await request(app.getHttpServer())
    .post('/api/v1/broadcast/webhook')
    .set('Content-Type', 'application/webhook+json')
    .set('Authorization', 'invalid-signature')
    .send(body)
    .expect(401);
  for (let n = 0; n < 2; n++)
    await request(app.getHttpServer())
      .post('/api/v1/broadcast/webhook')
      .set('Content-Type', 'application/webhook+json')
      .set('Authorization', signature)
      .send(body)
      .expect(200);
  let [stored] = await database.db
    .select()
    .from(schema.streamSessions)
    .where(eq(schema.streamSessions.id, session.sessionId));
  assert.equal(stored.state, 'interrupted');
  assert.equal(stored.version, 3);
  await p16Post(f.root.token, 'command', {
    sessionId: session.sessionId,
    version: 3,
    action: 'live',
    reason: 'Recovered approved feed is available again',
  }).expect(200);
  await database.db
    .update(schema.matchStaff)
    .set({ revokedAt: new Date() })
    .where(
      sql`${schema.matchStaff.matchId}=${matches[i].id} and ${schema.matchStaff.capability}='broadcast'`,
    );
  await request(app.getHttpServer())
    .post('/api/v1/broadcast/playback')
    .send({ matchId: matches[i].id })
    .expect(409);
  const publicStatus = (
    await request(app.getHttpServer())
      .get(`/api/v1/broadcast/status/${matches[i].id}`)
      .expect(200)
  ).body as { state: string };
  assert.equal(publicStatus.state, 'unavailable');
  const service = app.get(BroadcastService);
  await service.reconcile();
  [stored] = await database.db
    .select()
    .from(schema.streamSessions)
    .where(eq(schema.streamSessions.id, session.sessionId));
  assert.equal(stored.state, 'unavailable');
  const [job] = await database.db
    .select()
    .from(schema.backgroundJobs)
    .where(eq(schema.backgroundJobs.dedupeKey, `broadcast-stop:${stored.id}`));
  assert.ok(job);
  broadcastProvider.failStop = true;
  await assert.rejects(service.stopJob(job.payload));
  broadcastProvider.failStop = false;
  await service.stopJob(job.payload);
  assert.ok(broadcastProvider.stopped.includes(stored.providerSessionId!));
  await p16Post(f.root.token, 'credentials', { sessionId: stored.id }).expect(
    409,
  );
  await database.db
    .update(schema.matchStaff)
    .set({ revokedAt: null })
    .where(
      sql`${schema.matchStaff.matchId}=${matches[i].id} and ${schema.matchStaff.capability}='broadcast'`,
    );
  const replacement = (
    await p16Post(f.root.token, 'begin', {
      matchId: matches[i].id,
      reason: 'Replace retired feed under the same match URL',
    }).expect(200)
  ).body as { sessionId: string; version: number };
  assert.notEqual(replacement.sessionId, stored.id);
  await request(app.getHttpServer())
    .post('/api/v1/broadcast/webhook')
    .set('Content-Type', 'application/webhook+json')
    .set('Authorization', signature)
    .send(body)
    .expect(200);
  const [newSession] = await database.db
    .select()
    .from(schema.streamSessions)
    .where(eq(schema.streamSessions.id, replacement.sessionId));
  assert.equal(newSession.state, 'ready');
  await p16Post(f.root.token, 'command', {
    sessionId: replacement.sessionId,
    version: replacement.version,
    action: 'takedown',
    reason: 'Manager retires the replacement after rehearsal',
  }).expect(200);
  for (const r of begins.filter((r, n) => r.status === 200 && n !== i)) {
    const b = r.body as { sessionId: string; version: number };
    await p16Post(f.root.token, 'command', {
      sessionId: b.sessionId,
      version: b.version,
      action: 'end',
      reason: 'End remaining concurrent rehearsal feed',
    }).expect(200);
  }
  const after = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id));
  assert.deepEqual(after, matches);
  const results = await database.db
    .select()
    .from(schema.resultRevisions)
    .where(eq(schema.resultRevisions.tournamentId, f.event.id));
  assert.equal(results.length, 0);
});

void test('P15 pre-start replacement previews reject changed matches and preserve superseded draw identities', async () => {
  const f = await p11Setup();
  const initial = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare original championship draw',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: initial.id,
    revision: 1,
    reason: 'Publish the first reviewed draw',
  }).expect(200);
  const before = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id));
  const input = {
    tournamentId: f.event.id,
    replaceDrawId: initial.id,
    revision: initial.revision,
    method: 'random',
    order: [],
    reason: 'Review all affected teams before replacing unstarted pairings',
  };
  await p11Post(f.players[0].token, 'rebalance', input).expect(403);
  const preview = (await p11Post(f.root.token, 'rebalance', input).expect(200))
    .body as {
    id: string;
    revision: number;
    inputs: { replacement: { matches: unknown[] } };
  };
  assert.equal(preview.inputs.replacement.matches.length, before.length);
  await database.db
    .update(schema.matches)
    .set({ version: 2 })
    .where(eq(schema.matches.id, before[0].id));
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: preview.id,
    revision: preview.revision,
    reason: 'Stale replacement must fail without cancelling anything',
  }).expect(409);
  const unchanged = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id));
  assert.ok(unchanged.every((m) => m.state !== 'cancelled'));
  const current = (await p11Post(f.root.token, 'rebalance', input).expect(200))
    .body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: current.id,
    revision: current.revision,
    reason: 'Publish the refreshed replacement and retire the original',
  }).expect(200);
  const after = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id));
  assert.equal(after.length, before.length * 2);
  assert.ok(
    before.every((old) =>
      after.some((m) => m.id === old.id && m.state === 'cancelled'),
    ),
  );
  const [original] = await database.db
    .select()
    .from(schema.drawRevisions)
    .where(eq(schema.drawRevisions.id, initial.id));
  assert.ok(original.supersededAt);
  assert.ok(original.publishedAt);
  await p11Post(f.root.token, 'rebalance', input).expect(409);
  const active = after.find((m) => m.state !== 'cancelled')!;
  await database.db
    .update(schema.matches)
    .set({ startedAt: new Date(), state: 'in_progress' })
    .where(eq(schema.matches.id, active.id));
  await p11Post(f.root.token, 'rebalance', {
    ...input,
    replaceDrawId: current.id,
    revision: current.revision,
  }).expect(409);
});

void test('P17 anonymous projections expose only published competition data and current verified results', async () => {
  const f = await p15Setup();
  process.env.MATCH_ROOM_KEY = 'c'.repeat(64);
  await database.db
    .update(schema.tournaments)
    .set({ name: 'Public17 Privacy Cup' })
    .where(eq(schema.tournaments.id, f.event.id));
  await database.db.insert(schema.matchOperations).values({
    matchId: f.match.id,
    revision: 1,
    encryptedRoomDetails: 'PRIVATE17-ENCRYPTED-ROOM',
    privateInstructions: 'PRIVATE17-STAFF-NOTES',
    createdBy: f.root.userId,
    reason: 'Historical private-operation fixture for public projection tests',
  });
  const [sourceRule] = await database.db
    .select()
    .from(schema.ruleVersions)
    .where(eq(schema.ruleVersions.id, f.result.ruleVersionId));
  const [policy] = await database.db
    .select()
    .from(schema.eligibilityPolicies)
    .where(eq(schema.eligibilityPolicies.id, sourceRule.eligibilityPolicyId));
  const missingQualifiers = [randomUUID(), randomUUID()];
  await database.db
    .update(schema.eligibilityPolicies)
    .set({
      requirements: {
        ...policy.requirements,
        qualifierMode: 'all',
        qualifierIds: missingQualifiers,
      },
    })
    .where(eq(schema.eligibilityPolicies.id, policy.id));
  await database.db
    .update(schema.ruleVersions)
    .set({
      changeReason: 'PRIVATE17-RULE-AUDIT',
      rules: { ...sourceRule.rules, adminNotes: 'PRIVATE17-RULE-NOTES' },
    })
    .where(eq(schema.ruleVersions.id, sourceRule.id));
  await database.db
    .update(schema.resultScores)
    .set({ metrics: { private: 'PRIVATE17-METRICS' } })
    .where(eq(schema.resultScores.resultRevisionId, f.result.id));
  const [draft] = await database.db
    .insert(schema.resultRevisions)
    .values({
      matchId: f.match.id,
      tournamentId: f.event.id,
      ruleVersionId: sourceRule.id,
      revision: 2,
      enteredBy: f.root.userId,
      observationBasis: 'PRIVATE17-OBSERVATION',
      reason: 'PRIVATE17-DRAFT-REASON',
    })
    .returning();
  await database.db.insert(schema.resultScores).values(
    f.people.map((p, index) => ({
      resultRevisionId: draft.id,
      matchId: f.match.id,
      participantId: p.id,
      placement: index + 1,
      score: '999',
      outcome: index ? 'loss' : 'win',
      metrics: { private: 'PRIVATE17-DRAFT-METRICS' },
    })),
  );
  await database.db.insert(schema.streamSessions).values({
    matchId: f.match.id,
    broadcasterId: f.root.userId,
    provider: 'livekit',
    providerSessionId: `private17-${randomUUID()}`,
    publishingSecretRef: 'PRIVATE17-PUBLISH-SECRET',
    recordingRef: 'PRIVATE17-RECORDING',
    recordingExpiresAt: new Date(Date.now() + 60000),
    state: 'ended',
    startedAt: new Date(Date.now() - 60000),
    endedAt: new Date(),
  });
  const current = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/matches/${f.match.id}`)
      .expect(200)
  ).body as {
    match: { id: string };
    result: { revision: number; scores: { score: string }[] };
    replay: null;
  };
  assert.equal(current.match.id, f.match.id);
  assert.equal(current.result.revision, 1);
  assert.ok(current.result.scores.every((s) => s.score !== '999.000000'));
  assert.equal(current.replay, null);
  for (const path of [
    `public/tournaments/${f.event.id}`,
    `public/matches/${f.match.id}`,
    `competitions/public/${f.event.id}`,
    `operations/public/${f.event.id}`,
  ]) {
    const r = await request(app.getHttpServer())
      .get(`/api/v1/${path}`)
      .expect(200);
    assert.ok(!JSON.stringify(r.body).includes('PRIVATE17'), path);
    assert.ok(!JSON.stringify(r.body).includes('turnkey'), path);
  }
  const detail = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/tournaments/${f.event.id}`)
      .expect(200)
  ).body as {
    event: Record<string, unknown>;
    rules: Record<string, unknown>;
    participants: unknown[];
  };
  assert.equal(detail.event.ownerId, undefined);
  assert.equal(detail.rules.createdBy, undefined);
  assert.equal(detail.participants.length, 3);
  assert.ok(
    missingQualifiers.every((id) => !JSON.stringify(detail).includes(id)),
  );
  const other = (
    await database.db
      .select()
      .from(schema.matches)
      .where(eq(schema.matches.tournamentId, f.event.id))
  ).find((m) => m.id !== f.match.id)!;
  await database.db
    .update(schema.matches)
    .set({ state: 'cancelled', cancellationReason: 'PRIVATE17-CANCEL-REASON' })
    .where(eq(schema.matches.id, other.id));
  const cancelled = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/matches/${other.id}`)
      .expect(200)
  ).body as { stream: { state: string }; result: null };
  assert.equal(cancelled.stream.state, 'cancelled');
  assert.equal(cancelled.result, null);
  assert.ok(!JSON.stringify(cancelled).includes('PRIVATE17'));
  await database.db
    .update(schema.games)
    .set({ archivedAt: new Date() })
    .where(eq(schema.games.id, f.game.id));
  await request(app.getHttpServer())
    .get(`/api/v1/public/tournaments/${f.event.id}`)
    .expect(404);
  await database.db
    .update(schema.tournaments)
    .set({ state: 'archived' })
    .where(eq(schema.tournaments.id, f.event.id));
  await request(app.getHttpServer())
    .get(`/api/v1/public/tournaments/${f.event.id}`)
    .expect(200);
  await request(app.getHttpServer())
    .get(`/api/v1/public/matches/${f.match.id}`)
    .expect(200);
  const unpublished = await p09Setup();
  await request(app.getHttpServer())
    .get(`/api/v1/public/tournaments/${unpublished.event.id}`)
    .expect(404);
  await request(app.getHttpServer())
    .get(`/api/v1/public/matches/${randomUUID()}`)
    .expect(404);
  await request(app.getHttpServer())
    .get('/api/v1/public/matches/not-an-id')
    .expect(400);
});
void test('P17 discovery filters are literal, bounded and live badges recheck the original publisher lease', async () => {
  const f = await p11Setup();
  const draw = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      revision: 0,
      method: 'random',
      order: [],
      reason: 'Prepare public live discovery rehearsal',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: draw.id,
    revision: draw.revision,
    reason: 'Publish the match before public discovery',
  }).expect(200);
  const [match] = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id));
  await database.db
    .update(schema.tournaments)
    .set({ name: 'Public17 Live Cup' })
    .where(eq(schema.tournaments.id, f.event.id));
  await database.db.insert(schema.matchStaff).values({
    matchId: match.id,
    userId: f.root.userId,
    capability: 'broadcast',
    assignedBy: f.root.userId,
  });
  const session = (
    await p16Post(f.root.token, 'begin', {
      matchId: match.id,
      reason: 'Approve public discovery transport fixture',
    }).expect(200)
  ).body as { sessionId: string; version: number };
  broadcastProvider.ready = true;
  await p16Post(f.root.token, 'command', {
    sessionId: session.sessionId,
    version: session.version,
    action: 'live',
    reason: 'Server-observed screen fixture is ready',
  }).expect(200);
  const list = (
    await request(app.getHttpServer())
      .get('/api/v1/public/tournaments')
      .query({
        query: 'Public17 Live',
        status: 'live',
        gameId: f.game.id,
        category: 'community',
      })
      .expect(200)
  ).body as { items: { id: string; live: boolean }[] };
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].id, f.event.id);
  assert.equal(list.items[0].live, true);
  const literal = (
    await request(app.getHttpServer())
      .get('/api/v1/public/tournaments')
      .query({ query: 'Public17%' })
      .expect(200)
  ).body as { items: unknown[] };
  assert.equal(literal.items.length, 0);
  for (const q of [
    { offset: -1 },
    { status: 'secret' },
    { category: 'admin' },
    { gameId: 'bad' },
    { query: 'x'.repeat(81) },
    { private: 'true' },
  ])
    await request(app.getHttpServer())
      .get('/api/v1/public/tournaments')
      .query(q)
      .expect(400);
  const [publishedGame] = await database.db
    .select()
    .from(schema.games)
    .where(eq(schema.games.id, f.game.id));
  await database.db
    .update(schema.games)
    .set({ publishedAt: null })
    .where(eq(schema.games.id, f.game.id));
  await request(app.getHttpServer())
    .post('/api/v1/broadcast/playback')
    .send({ matchId: match.id })
    .expect(404);
  await database.db
    .update(schema.games)
    .set({ publishedAt: publishedGame.publishedAt })
    .where(eq(schema.games.id, f.game.id));
  await database.db
    .update(schema.matchStaff)
    .set({ revokedAt: new Date() })
    .where(
      sql`${schema.matchStaff.matchId}=${match.id} and ${schema.matchStaff.capability}='broadcast'`,
    );
  const revoked = (
    await request(app.getHttpServer())
      .get('/api/v1/public/tournaments')
      .query({ status: 'live', gameId: f.game.id })
      .expect(200)
  ).body as { items: unknown[] };
  assert.equal(revoked.items.length, 0);
  const view = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/matches/${match.id}`)
      .expect(200)
  ).body as { stream: { state: string }; match: { live: boolean } };
  assert.equal(view.stream.state, 'unavailable');
  assert.equal(view.match.live, false);
  await app.get(BroadcastService).reconcile();
  const [base] = await database.db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.id, f.event.id));
  const [rule] = await database.db
    .select()
    .from(schema.ruleVersions)
    .where(eq(schema.ruleVersions.tournamentId, f.event.id));
  for (let j = 0; j < 14; j++) {
    const id = randomUUID();
    await database.db.insert(schema.tournaments).values({
      ...base,
      id,
      slug: `page17-${id}`,
      name: `Pagination17 Event ${j}`,
    });
    await database.db
      .insert(schema.ruleVersions)
      .values({ ...rule, id: randomUUID(), tournamentId: id });
  }
  const first = (
    await request(app.getHttpServer())
      .get('/api/v1/public/tournaments')
      .query({ query: 'Pagination17' })
      .expect(200)
  ).body as { items: { id: string }[]; hasMore: boolean };
  const second = (
    await request(app.getHttpServer())
      .get('/api/v1/public/tournaments')
      .query({ query: 'Pagination17', offset: 12 })
      .expect(200)
  ).body as { items: { id: string }[]; hasMore: boolean };
  assert.equal(first.items.length, 12);
  assert.equal(first.hasMore, true);
  assert.equal(second.items.length, 2);
  assert.equal(second.hasMore, false);
  assert.ok(second.items.every((e) => !first.items.some((a) => a.id === e.id)));
});
void test('P17 standings publish only current verified sources and retain category-scoped historical finals', async () => {
  const f = await p15Setup();
  await database.db
    .update(schema.tournaments)
    .set({ state: 'completed' })
    .where(eq(schema.tournaments.id, f.event.id));
  const [snapshot] = await database.db
    .insert(schema.standingSnapshots)
    .values({
      tournamentId: f.event.id,
      ruleVersionId: f.result.ruleVersionId,
      revision: 1,
      final: true,
      createdBy: f.reviewer.userId,
      publishedAt: new Date(),
    })
    .returning();
  await database.db.insert(schema.standingSources).values({
    snapshotId: snapshot.id,
    tournamentId: f.event.id,
    resultRevisionId: f.result.id,
  });
  await database.db.insert(schema.standingRows).values(
    f.people.map((p, j) => ({
      snapshotId: snapshot.id,
      tournamentId: f.event.id,
      entryId: p.entryId,
      position: j + 1,
      played: 1,
      wins: j ? 0 : 1,
      losses: j ? 1 : 0,
      points: j ? '0' : '10',
      progression: j ? ('eliminated' as const) : ('qualified' as const),
      tiebreakValues: { private: 'PRIVATE17-TIEBREAK-NOTES' },
    })),
  );
  await database.db
    .update(schema.entries)
    .set({ progression: 'qualified' })
    .where(eq(schema.entries.id, f.people[0].entryId));
  const pending = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/tournaments/${f.event.id}`)
      .expect(200)
  ).body as { participants: { entryId: string; progression: string }[] };
  assert.equal(
    pending.participants.find((p) => p.entryId === f.people[0].entryId)
      ?.progression,
    'pending',
  );
  const before = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/tournaments/${f.event.id}`)
      .expect(200)
  ).body as {
    event: { category: string };
    standings: { final: boolean; rows: { progression: string }[] };
  };
  assert.equal(before.event.category, 'community');
  assert.equal(before.standings.final, true);
  assert.equal(before.standings.rows[0].progression, 'qualified');
  await database.db.insert(schema.progressionEvents).values(
    f.people.map((p, j) => ({
      tournamentId: f.event.id,
      sourceResultId: f.result.id,
      entryId: p.entryId,
      state: j ? ('eliminated' as const) : ('qualified' as const),
      effectKey: `public17-${randomUUID()}`,
      reason: 'Historical published progression fixture',
    })),
  );
  const matchView = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/matches/${f.match.id}`)
      .expect(200)
  ).body as { result: { scores: { progression: string }[] } };
  assert.equal(matchView.result.scores[0].progression, 'qualified');

  assert.ok(!JSON.stringify(before).includes('PRIVATE17'));
  await database.db
    .update(schema.resultRevisions)
    .set({ state: 'superseded' })
    .where(eq(schema.resultRevisions.id, f.result.id));
  const stale = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/tournaments/${f.event.id}`)
      .expect(200)
  ).body as { standings: null };
  assert.equal(stale.standings, null);
});

function resultPost(token: string, path: string, body: object) {
  return request(app.getHttpServer())
    .post(`/api/v1/results/${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}
void test('P13 reviewed no-shows qualify without manufacturing played activity or wins', async () => {
  const f = await p11Setup('single_elimination');
  const verifier = await staffAccount(['admin:access']);
  await p05Step(verifier);
  const draw = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare independently reviewed no-show scenario',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: draw.id,
    revision: draw.revision,
    reason: 'Publish reviewed no-show scenario draw',
  }).expect(200);
  // Advance only the fixture clock; all attendance, no-show and result writes use the API.
  await database.db
    .update(schema.tournaments)
    .set({
      registrationOpensAt: new Date(Date.now() - 14400000),
      registrationClosesAt: new Date(Date.now() - 10800000),
      participantLockAt: new Date(Date.now() - 7200000),
      startsAt: new Date(Date.now() - 3600000),
    })
    .where(eq(schema.tournaments.id, f.event.id));
  const match = (
    await database.db.execute<{ id: string }>(
      sql`select m.id from matches m join match_participants p on p.match_id=m.id where m.tournament_id=${f.event.id} group by m.id having count(p.id)=2 limit 1`,
    )
  ).rows[0];
  await database.db.insert(schema.matchStaff).values([
    {
      matchId: match.id,
      userId: f.root.userId,
      capability: 'host',
      assignedBy: f.root.userId,
    },
    {
      matchId: match.id,
      userId: f.root.userId,
      capability: 'audit',
      assignedBy: f.root.userId,
    },
    {
      matchId: match.id,
      userId: verifier.userId,
      capability: 'verify',
      assignedBy: f.root.userId,
    },
  ]);
  await p11Post(f.root.token, 'schedule', {
    matchId: match.id,
    version: 1,
    startsAt: new Date(Date.now() - 3600000).toISOString(),
    durationMinutes: 1,
    preparationMinutes: 0,
    resource: '',
    reason: 'Schedule an elapsed no-show attendance window',
  }).expect(200);
  const participants = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, match.id))
    .orderBy(schema.matchParticipants.position);
  await p11Post(f.root.token, 'command', {
    matchId: match.id,
    version: 2,
    action: 'attendance',
    participantId: participants[1].id,
    attendance: 'absent',
    reason: 'Host confirms the opponent did not attend',
  }).expect(200);
  await p11Post(f.root.token, 'command', {
    matchId: match.id,
    version: 3,
    action: 'no_show',
    reason: 'Grace elapsed and the absent team requires a reviewed forfeit',
  }).expect(200);
  const body = {
    matchId: match.id,
    version: 4,
    scores: participants.map((p, index) => ({
      participantId: p.id,
      placement: index + 1,
      outcome: index ? 'forfeit' : 'win',
    })),
    observation:
      'Host attendance and elapsed grace confirm no gameplay occurred',
    reason: 'Record the reviewed unplayed forfeit accurately',
  };
  await resultPost(f.root.token, 'draft', {
    ...body,
    scores: body.scores.map((sc) => ({
      ...sc,
      outcome: sc.placement === 1 ? 'win' : 'loss',
    })),
  }).expect(409);
  const result = (await resultPost(f.root.token, 'draft', body).expect(200))
    .body as { id: string };
  await resultPost(f.root.token, 'command', {
    resultId: result.id,
    version: 1,
    action: 'submit',
    reason: 'Submit no-show observation for independent review',
  }).expect(200);
  await resultPost(verifier.token, 'command', {
    resultId: result.id,
    version: 2,
    action: 'verify',
    reason: 'Independently confirm the unplayed forfeit',
  }).expect(200);
  const rows = (
    await database.db.execute<{ played: number; wins: number }>(
      sql`select sr.played,sr.wins from standing_rows sr join standing_snapshots ss on ss.id=sr.snapshot_id where ss.tournament_id=${f.event.id} and ss.superseded_at is null`,
    )
  ).rows;
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.played === 0 && r.wins === 0));
  const activities = (
    await database.db.execute(
      sql`select 1 from team_activity where details->>'matchId'=${match.id}`,
    )
  ).rows;
  assert.equal(activities.length, 0);
  const remaining = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id))
    .orderBy(schema.matches.ordinal);
  const final = remaining.at(-1)!;
  await p11Post(f.root.token, 'command', {
    matchId: final.id,
    version: final.version,
    action: 'cancel',
    reason: 'Cancel the required final pending an explicit operational ruling',
  }).expect(200);
  const bye = remaining.find((m) => m.id !== match.id && m.id !== final.id)!;
  const [byeParticipant] = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, bye.id));
  await database.db.insert(schema.matchStaff).values([
    {
      matchId: bye.id,
      userId: f.root.userId,
      capability: 'audit',
      assignedBy: f.root.userId,
    },
    {
      matchId: bye.id,
      userId: verifier.userId,
      capability: 'verify',
      assignedBy: f.root.userId,
    },
  ]);
  const byeResult = (
    await resultPost(f.root.token, 'draft', {
      matchId: bye.id,
      version: bye.version,
      scores: [
        { participantId: byeParticipant.id, placement: 1, outcome: 'win' },
      ],
      observation:
        'Verify the published unplayed bye after the final was cancelled',
      reason:
        'Audit the remaining first-round bye without declaring a champion',
    }).expect(200)
  ).body as { id: string };
  await resultPost(f.root.token, 'command', {
    resultId: byeResult.id,
    version: 1,
    action: 'submit',
    reason: 'Submit the published bye for independent verification',
  }).expect(200);
  await resultPost(verifier.token, 'command', {
    resultId: byeResult.id,
    version: 2,
    action: 'verify',
    reason:
      'Independently verify the bye while the required final is cancelled',
  }).expect(200);
  const [unresolvedEvent] = await database.db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.id, f.event.id));
  assert.notEqual(unresolvedEvent.state, 'completed');
  const latestFinal = (
    await database.db.execute<{ final: boolean }>(
      sql`select final from standing_snapshots where tournament_id=${f.event.id} and superseded_at is null`,
    )
  ).rows;
  assert.ok(
    latestFinal.length > 0 && latestFinal.every((snapshot) => !snapshot.final),
  );
});
void test('P13/P14 staff drafts, independent verification, bye qualification and a full championship use real result producers', async () => {
  const f = await p11Setup(
    'single_elimination',
    {
      achievementTypes: [
        'placement',
        'participation',
        'qualification',
        'champion',
      ],
    },
    'official',
  );
  const verifier = await staffAccount(['admin:access']);
  await p05Step(verifier);
  const d = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare score producer championship',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: d.id,
    revision: d.revision,
    reason: 'Publish score producer championship',
  }).expect(200);
  await database.db
    .update(schema.tournaments)
    .set({
      registrationOpensAt: new Date(Date.now() - 14400000),
      registrationClosesAt: new Date(Date.now() - 10800000),
      participantLockAt: new Date(Date.now() - 7200000),
      startsAt: new Date(Date.now() - 3600000),
    })
    .where(eq(schema.tournaments.id, f.event.id));
  const matches = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id))
    .orderBy(schema.matches.ordinal);
  for (const match of matches) {
    const participants = await database.db
      .select()
      .from(schema.matchParticipants)
      .where(eq(schema.matchParticipants.matchId, match.id))
      .orderBy(schema.matchParticipants.position);
    assert.ok(
      participants.length > 0,
      'Earlier verified results materialise the final participants',
    );
    await database.db.insert(schema.matchStaff).values([
      {
        matchId: match.id,
        userId: f.root.userId,
        capability: 'audit',
        assignedBy: f.root.userId,
      },
      {
        matchId: match.id,
        userId: f.root.userId,
        capability: 'host',
        assignedBy: f.root.userId,
      },
      {
        matchId: match.id,
        userId: verifier.userId,
        capability: 'verify',
        assignedBy: f.root.userId,
      },
    ]);
    if (participants.length === 2) {
      const scheduled = (
        await p11Post(f.root.token, 'schedule', {
          matchId: match.id,
          version: 1,
          startsAt: new Date(
            Date.now() - 3600000 + match.ordinal * 300000,
          ).toISOString(),
          durationMinutes: 1,
          preparationMinutes: 0,
          resource: '',
          reason: 'Schedule actual audited championship play',
        }).expect(200)
      ).body as { version?: number };
      void scheduled;
      let version = 2;
      for (const p of participants) {
        await p11Post(f.root.token, 'command', {
          matchId: match.id,
          version: version++,
          action: 'attendance',
          participantId: p.id,
          attendance: 'present',
          reason: 'Host confirms all competing players',
        }).expect(200);
      }
      await p11Post(f.root.token, 'command', {
        matchId: match.id,
        version: version++,
        action: 'start',
        reason: 'Begin staff observed competitive play',
      }).expect(200);
      await p11Post(f.root.token, 'command', {
        matchId: match.id,
        version: version++,
        action: 'end',
        reason: 'Observed gameplay has now finished',
      }).expect(200);
    }
    const [fresh] = await database.db
      .select()
      .from(schema.matches)
      .where(eq(schema.matches.id, match.id));
    const body = {
      matchId: match.id,
      version: fresh.version,
      scores: participants.map((p, index) => ({
        participantId: p.id,
        placement: index + 1,
        score: index ? '1' : '3',
        outcome: index ? 'loss' : 'win',
      })),
      observation:
        'Staff directly observed the complete match or published bye',
      reason: 'Record the directly observed outcome',
    };
    await resultPost(f.players[0].token, 'draft', body).expect(403);
    await resultPost(f.root.token, 'draft', {
      ...body,
      scores: [{ ...body.scores[0], participantId: randomUUID() }],
    }).expect(400);
    const draft = (await resultPost(f.root.token, 'draft', body).expect(200))
      .body as { id: string; version: number };
    const publicBefore = (
      await request(app.getHttpServer())
        .get(`/api/v1/public/matches/${match.id}`)
        .expect(200)
    ).body as { result: unknown };
    assert.equal(publicBefore.result, null);
    await resultPost(f.root.token, 'command', {
      resultId: draft.id,
      version: 1,
      action: 'verify',
      reason: 'Auditors cannot verify their own result',
    }).expect(403);
    await resultPost(f.root.token, 'command', {
      resultId: draft.id,
      version: 1,
      action: 'submit',
      reason: 'Submit independent staff review',
    }).expect(200);
    await resultPost(verifier.token, 'command', {
      resultId: draft.id,
      version: 1,
      action: 'verify',
      reason: 'Reject a stale independent staff review',
    }).expect(409);
    const verified = {
      resultId: draft.id,
      version: 2,
      action: 'verify',
      reason: 'Independent verifier confirms observed result',
    };
    await resultPost(verifier.token, 'command', verified).expect(200);
    await resultPost(verifier.token, 'command', verified).expect(409);
    const pub = (
      await request(app.getHttpServer())
        .get(`/api/v1/public/matches/${match.id}`)
        .expect(200)
    ).body as { result: { scores: unknown[] } };
    assert.equal(pub.result.scores.length, participants.length);
  }
  const [event] = await database.db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.id, f.event.id));
  assert.equal(event.state, 'completed');
  const pub = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/tournaments/${f.event.id}`)
      .expect(200)
  ).body as {
    standings: {
      final: boolean;
      rows: { position: number; progression: string }[];
    };
  };
  assert.equal(pub.standings.final, true);
  assert.equal(pub.standings.rows.length, 3);
  assert.equal(pub.standings.rows[0].progression, 'qualified');
  const seasonTable = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/seasons/${f.input.seasonId}`)
      .expect(200)
  ).body as {
    competitions: {
      event: { category: string };
      standings: { final: boolean };
    }[];
  };
  assert.equal(seasonTable.competitions.length, 1);
  assert.ok(
    seasonTable.competitions.every((c) => c.event.category === 'official'),
  );
  assert.equal(seasonTable.competitions[0].standings.final, true);
  const nextSeason = (
    await p09Post(f.root.token, 'season', {
      gameId: f.game.id,
      name: 'Next independent season',
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      endsAt: new Date(Date.now() + 172800000).toISOString(),
      reason: 'Start a fresh season while preserving the previous final',
    }).expect(200)
  ).body as { id: string };
  await request(app.getHttpServer())
    .get(`/api/v1/public/seasons/${nextSeason.id}`)
    .expect(404);
  const privateSeasons = (
    await request(app.getHttpServer())
      .get('/api/v1/competitions/workspace')
      .set('Authorization', `Bearer ${f.players[0].token}`)
      .expect(200)
  ).body as { seasons: unknown[] };
  assert.equal(privateSeasons.seasons.length, 0);

  const sources = await database.db
    .select()
    .from(schema.resultRevisions)
    .where(eq(schema.resultRevisions.tournamentId, f.event.id));
  assert.equal(sources.filter((r) => r.state === 'verified').length, 3);

  await database.db.insert(schema.permissionGrants).values({
    userId: verifier.userId,
    capability: 'achievements:issue',
    tournamentId: f.event.id,
    grantedBy: f.root.userId,
  });
  const record = (token: string, body: object) =>
    request(app.getHttpServer())
      .post('/api/v1/records/command')
      .set('Authorization', `Bearer ${token}`)
      .send({
        tournamentId: f.event.id,
        reason: 'Issue an attributable verified competitive record',
        ...body,
      });
  await record(f.root.token, { action: 'approve_issuer' }).expect(200);
  const champion = (
    await database.db.execute<{ teamId: string }>(
      sql`select e.team_id as "teamId" from standing_rows sr join entries e on e.id=sr.entry_id join standing_snapshots ss on ss.id=sr.snapshot_id where ss.tournament_id=${f.event.id} and ss.final and ss.superseded_at is null and sr.position=1`,
    )
  ).rows[0];
  await record(verifier.token, {
    action: 'issue',
    type: 'community_win',
    teamId: champion.teamId,
  }).expect(400);
  const award = (
    await record(verifier.token, {
      action: 'issue',
      type: 'placement',
      teamId: champion.teamId,
    }).expect(200)
  ).body as { id: string; onChain: string };
  assert.equal(award.onChain, 'deferred');
  const runnerUp = (
    await database.db.execute<{ teamId: string }>(
      sql`select e.team_id as "teamId" from standing_rows sr join entries e on e.id=sr.entry_id join standing_snapshots ss on ss.id=sr.snapshot_id where ss.tournament_id=${f.event.id} and ss.final and ss.superseded_at is null and sr.position=2`,
    )
  ).rows[0];
  await record(verifier.token, {
    action: 'issue',
    type: 'qualification',
    teamId: runnerUp.teamId,
  }).expect(200);

  await record(verifier.token, {
    action: 'issue',
    type: 'official_championship',
    teamId: champion.teamId,
  }).expect(200);
  await record(verifier.token, {
    action: 'issue',
    type: 'participation',
    userId: f.root.userId,
  }).expect(400);
  await record(verifier.token, {
    action: 'issue',
    type: 'participation',
    userId: f.players[0].userId,
  }).expect(200);
  const eligiblePlayers = (
    await request(app.getHttpServer())
      .get(`/api/v1/records/work/${f.event.id}`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .expect(200)
  ).body as { players: { id: string }[] };
  assert.ok(eligiblePlayers.players.some((p) => p.id === f.players[0].userId));
  assert.ok(!eligiblePlayers.players.some((p) => p.id === f.root.userId));
  assert.equal(
    (
      (
        await record(verifier.token, {
          action: 'issue',
          type: 'placement',
          teamId: champion.teamId,
        }).expect(200)
      ).body as { id: string }
    ).id,
    award.id,
  );
  // Correct an actually verified semifinal after its final has been played.
  const semifinal = matches.find(
    (m) =>
      m.ordinal < 3 &&
      sources.find((r) => r.matchId === m.id)?.observationBasis !== 'staff_bye',
  )!;
  const people = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, semifinal.id))
    .orderBy(schema.matchParticipants.position);
  const [entry] = await database.db
    .select()
    .from(schema.entries)
    .where(eq(schema.entries.id, people[0].entryId));
  const owner = f.players[f.teams.findIndex((t) => t.id === entry.teamId)];
  await database.db.insert(schema.matchStaff).values({
    matchId: semifinal.id,
    userId: verifier.userId,
    capability: 'resolve_dispute',
    assignedBy: f.root.userId,
  });
  const review = (
    await p15Post(owner.token, 'appeal', {
      matchId: semifinal.id,
      teamId: entry.teamId,
      reason: 'Appeal a reviewed observation discrepancy',
    }).expect(200)
  ).body as { id: string };
  await p15Post(verifier.token, 'claim', {
    id: review.id,
    version: 1,
    reason: 'Independently review the completed source outcome',
  }).expect(200);
  const correction = (
    await p15Post(f.root.token, 'draft', {
      id: review.id,
      version: 2,
      sourceResultId: sources.find((r) => r.matchId === semifinal.id)!.id,
      scores: people.map((p, index) => ({
        participantId: p.id,
        placement: index ? 1 : 2,
        score: index ? '3' : '1',
        outcome: index ? 'win' : 'loss',
      })),
      observation:
        'Independent audit confirms the original participant order was reversed',
      reason: 'Correct the observed semifinal result',
    }).expect(200)
  ).body as { resultId: string };
  const preview = (
    await request(app.getHttpServer())
      .get(`/api/v1/reviews/impact/${review.id}`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .expect(200)
  ).body as { fingerprint: string; requiresExplicitRuling: boolean };
  assert.equal(preview.requiresExplicitRuling, true);
  const decision = {
    id: review.id,
    version: 2,
    fingerprint: preview.fingerprint,
    resultId: correction.resultId,
    reason:
      'Void the affected final and order a fresh independently audited replay',
    replayDownstream: false,
  };
  await p15Post(verifier.token, 'apply', decision).expect(409);
  const applied = (
    await p15Post(verifier.token, 'apply', {
      ...decision,
      replayDownstream: true,
    }).expect(200)
  ).body as { replays: Record<string, string> };
  await p15Post(verifier.token, 'apply', {
    ...decision,
    replayDownstream: true,
  }).expect(409);
  const oldFinal = matches.at(-1)!;
  assert.ok(applied.replays[oldFinal.id]);
  const [cancelled] = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.id, oldFinal.id));
  assert.equal(cancelled.state, 'cancelled');
  assert.ok(cancelled.startedAt);
  const replacementPeople = await database.db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, applied.replays[oldFinal.id]));
  assert.equal(replacementPeople.length, 2);
  const after = (
    await request(app.getHttpServer())
      .get(`/api/v1/public/tournaments/${f.event.id}`)
      .expect(200)
  ).body as { standings: { final: boolean } };
  assert.equal(after.standings.final, false);
  const [revokedAward] = await database.db
    .select()
    .from(schema.achievements)
    .where(eq(schema.achievements.id, award.id));
  assert.ok(revokedAward.revokedAt);
  const [reopened] = await database.db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.id, f.event.id));
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: reopened.version,
    action: 'cancel',
    reason:
      'Platform ends the reopened event after resolving reviews and broadcasts',
  }).expect(200);
  const [closedEvent] = await database.db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.id, f.event.id));
  assert.equal(closedEvent.state, 'cancelled');
  const [retainedFinal] = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.id, oldFinal.id));
  assert.equal(+retainedFinal.startedAt!, +cancelled.startedAt);
  const [retainedResult] = await database.db
    .select()
    .from(schema.resultRevisions)
    .where(eq(schema.resultRevisions.id, correction.resultId));
  assert.equal(retainedResult.state, 'verified');
});

void test('P14 placement series wait for every verified match and resolve ties with an extra audited match', async () => {
  const f = await p11Setup('placement_heats', {
    teamsPerHeat: 2,
    advance: 1,
    matchesPerStage: 2,
    placementPoints: [1, 0],
  });
  const verifier = await staffAccount(['admin:access']);
  await p05Step(verifier);
  const draw = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare multiple-game heat qualification',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: draw.id,
    revision: draw.revision,
    reason: 'Publish frozen placement series',
  }).expect(200);
  await database.db
    .update(schema.tournaments)
    .set({
      registrationOpensAt: new Date(Date.now() - 14400000),
      registrationClosesAt: new Date(Date.now() - 10800000),
      participantLockAt: new Date(Date.now() - 7200000),
      startsAt: new Date(Date.now() - 7200000),
    })
    .where(eq(schema.tournaments.id, f.event.id));
  let played = 0;
  for (let loop = 0; loop < 10; loop++) {
    const candidates = (
      await database.db.execute<{ id: string; ordinal: number }>(
        sql`select m.id,m.ordinal from matches m where m.tournament_id=${f.event.id} and not exists(select 1 from result_revisions rr where rr.match_id=m.id and rr.state='verified') and (select count(*) from match_participants mp where mp.match_id=m.id)=(select count(*) from draw_slots ds where ds.match_id=m.id and not ds.bye) order by m.ordinal`,
      )
    ).rows;
    if (!candidates.length) break;
    const match = candidates[0];
    const people = await database.db
      .select()
      .from(schema.matchParticipants)
      .where(eq(schema.matchParticipants.matchId, match.id))
      .orderBy(schema.matchParticipants.position);
    await database.db.insert(schema.matchStaff).values([
      {
        matchId: match.id,
        userId: f.root.userId,
        capability: 'audit',
        assignedBy: f.root.userId,
      },
      {
        matchId: match.id,
        userId: f.root.userId,
        capability: 'host',
        assignedBy: f.root.userId,
      },
      {
        matchId: match.id,
        userId: verifier.userId,
        capability: 'verify',
        assignedBy: f.root.userId,
      },
    ]);
    let version = 1;
    if (people.length > 1) {
      await p11Post(f.root.token, 'schedule', {
        matchId: match.id,
        version: version++,
        startsAt: new Date(
          Date.now() - 3600000 + played * 120000,
        ).toISOString(),
        durationMinutes: 1,
        preparationMinutes: 0,
        resource: '',
        reason: 'Schedule the next observed heat game',
      }).expect(200);
      for (const p of people)
        await p11Post(f.root.token, 'command', {
          matchId: match.id,
          version: version++,
          action: 'attendance',
          participantId: p.id,
          attendance: 'present',
          reason: 'Verify attendance for heat game',
        }).expect(200);
      await p11Post(f.root.token, 'command', {
        matchId: match.id,
        version: version++,
        action: 'start',
        reason: 'Begin actual heat game observation',
      }).expect(200);
      await p11Post(f.root.token, 'command', {
        matchId: match.id,
        version: version++,
        action: 'end',
        reason: 'Finish actual heat game observation',
      }).expect(200);
    }
    const reversed = match.ordinal === 2;
    const draft = (
      await resultPost(f.root.token, 'draft', {
        matchId: match.id,
        version,
        scores: people.map((p, index) => ({
          participantId: p.id,
          placement: reversed ? people.length - index : index + 1,
          score: '1',
          outcome: 'placed',
        })),
        observation:
          'Auditor observed the complete placement or authorised walkover',
        reason: 'Record observed placement under frozen rules',
      }).expect(200)
    ).body as { id: string };
    await resultPost(f.root.token, 'command', {
      resultId: draft.id,
      version: 1,
      action: 'submit',
      reason: 'Submit observed heat placements',
    }).expect(200);
    await resultPost(verifier.token, 'command', {
      resultId: draft.id,
      version: 2,
      action: 'verify',
      reason: 'Independently verify observed placements',
    }).expect(200);
    played++;
  }
  const [event] = await database.db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.id, f.event.id));
  assert.equal(event.state, 'completed');
  assert.ok(
    played > 6,
    'Tied two-game heat creates an additional audited match',
  );
  const snapshots = await database.db
    .select()
    .from(schema.standingSnapshots)
    .where(eq(schema.standingSnapshots.tournamentId, f.event.id));
  assert.equal(snapshots.filter((s) => s.final && !s.supersededAt).length, 1);
  const [stage] = await database.db
    .select()
    .from(schema.stages)
    .where(eq(schema.stages.tournamentId, f.event.id));
  const ties = Object.values(
    stage.configuration.tiebreaks as Record<string, string[]>,
  ).flat();
  assert.equal(ties.length, 1);
  async function correct(matchId: string) {
    await database.db
      .insert(schema.matchStaff)
      .values({
        matchId,
        userId: verifier.userId,
        capability: 'resolve_dispute',
        assignedBy: f.root.userId,
      })
      .onConflictDoNothing();
    const [source] = await database.db
      .select()
      .from(schema.resultRevisions)
      .where(
        sql`${schema.resultRevisions.matchId}=${matchId} and ${schema.resultRevisions.state}='verified'`,
      );
    const people = await database.db
      .select()
      .from(schema.matchParticipants)
      .where(eq(schema.matchParticipants.matchId, matchId))
      .orderBy(schema.matchParticipants.position);
    const c = (
      await p15Post(verifier.token, 'appeal', {
        matchId,
        reason: 'Recheck this played component of the qualification series',
      }).expect(200)
    ).body as { id: string };
    await p15Post(verifier.token, 'claim', {
      id: c.id,
      version: 1,
      reason: 'Hold dependent matches while auditing the series',
    }).expect(200);
    const draft = (
      await p15Post(f.root.token, 'draft', {
        id: c.id,
        version: 2,
        sourceResultId: source.id,
        scores: people.map((p, index) => ({
          participantId: p.id,
          placement: people.length - index,
          score: '1',
          outcome: 'placed',
        })),
        observation:
          'Auditor confirms that the observed placement order was reversed',
        reason: 'Correct the observed series component',
      }).expect(200)
    ).body as { resultId: string };
    const impact = (
      await request(app.getHttpServer())
        .get(`/api/v1/reviews/impact/${c.id}`)
        .set('Authorization', `Bearer ${verifier.token}`)
        .expect(200)
    ).body as { fingerprint: string; progression: unknown[] };
    assert.ok(
      impact.progression.length > 0,
      'Component corrections preview canonical qualification effects',
    );
    await p15Post(verifier.token, 'apply', {
      id: c.id,
      version: 2,
      resultId: draft.resultId,
      fingerprint: impact.fingerprint,
      replayDownstream: true,
      reason:
        'Independently correct the component and replace all affected downstream play',
    }).expect(200);
  }
  await correct(ties[0]);
  const current = (
    await database.db
      .select()
      .from(schema.standingSnapshots)
      .where(
        sql`${schema.standingSnapshots.tournamentId}=${f.event.id} and ${schema.standingSnapshots.supersededAt} is null`,
      )
  )[0];
  assert.equal(current.final, false);
  const [firstGame] = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, f.event.id))
    .orderBy(schema.matches.ordinal)
    .limit(1);
  await correct(firstGame.id);
  const [oldTie] = await database.db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.id, ties[0]));
  assert.equal(oldTie.state, 'cancelled');
  const activeEffects = await database.db.execute<{ n: number }>(
    sql`select count(*)::int as n from (select pe.entry_id,pe.source_result_id from progression_events pe join result_revisions rr on rr.id=pe.source_result_id where pe.tournament_id=${f.event.id} and pe.superseded_at is null and rr.state='verified' group by pe.entry_id,pe.source_result_id having count(*)>1) duplicate`,
  );
  assert.equal(activeEffects.rows[0].n, 0);
});

void test('P18 inbox ownership, essential preferences and email retry never change competition outcomes', async () => {
  const owner = await account(randomUUID()),
    other = await account(randomUUID());
  const [n] = await database.db
    .insert(schema.notifications)
    .values({
      userId: owner.userId,
      type: 'test.optional',
      payload: { roomSecret: 'private sentinel', matchId: randomUUID() },
      dedupeKey: randomUUID(),
      essential: false,
    })
    .returning();
  const get = (token: string) =>
    request(app.getHttpServer())
      .get('/api/v1/notifications/inbox')
      .set('Authorization', `Bearer ${token}`);
  const cmd = (token: string, body: object) =>
    request(app.getHttpServer())
      .post('/api/v1/notifications/command')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const inbox = (await get(owner.token).expect(200)).body as {
    items: { id: string; payload: unknown }[];
  };
  assert.ok(inbox.items.some((x) => x.id === n.id));
  assert.ok(!JSON.stringify(inbox).includes('private sentinel'));
  await cmd(other.token, { action: 'read', id: n.id }).expect(404);
  await cmd(owner.token, { action: 'read', id: n.id }).expect(200);
  await cmd(owner.token, {
    action: 'preference',
    channel: 'in_app',
    type: '*',
    enabled: false,
  }).expect(200);
  assert.equal(
    ((await get(owner.token).expect(200)).body as { items: unknown[] }).items
      .length,
    0,
  );
  const [essential] = await database.db
    .insert(schema.notifications)
    .values({
      userId: owner.userId,
      type: 'match.assignment',
      payload: {},
      dedupeKey: randomUUID(),
      essential: true,
    })
    .returning();
  assert.equal(
    ((await get(owner.token).expect(200)).body as { items: unknown[] }).items
      .length,
    1,
  );
  // Isolate the delivery being rehearsed from other fixtures in this disposable database.
  await database.db.insert(schema.notificationDeliveries).values({
    notificationId: essential.id,
    channel: 'email',
    createdAt: new Date(0),
  });
  emailProvider.enabled = false;
  await app.get(NotificationsService).reconcile();
  let delivery = (
    await database.db
      .select()
      .from(schema.notificationDeliveries)
      .where(eq(schema.notificationDeliveries.notificationId, essential.id))
  )[0];
  assert.equal(delivery.lastErrorCode, 'MAIL_NOT_CONFIGURED');
  emailProvider.enabled = true;
  await cmd(owner.token, { action: 'retry', id: essential.id }).expect(200);
  // Process the selected pending delivery first without invoking any real provider.
  await database.db
    .update(schema.notificationDeliveries)
    .set({ createdAt: new Date(0) })
    .where(eq(schema.notificationDeliveries.id, delivery.id));
  await app.get(NotificationsService).reconcile();
  delivery = (
    await database.db
      .select()
      .from(schema.notificationDeliveries)
      .where(eq(schema.notificationDeliveries.id, delivery.id))
  )[0];
  assert.equal(delivery.state, 'succeeded');
  assert.ok(emailProvider.sent.includes(`hiosis-notification:${essential.id}`));
});
void test('P18 inactivity protects accepted teams, preserves history and reactivation enforces capacity', async () => {
  const f = await p09Setup();
  await request(app.getHttpServer())
    .post('/api/v1/lifecycle/policy')
    .set('Authorization', `Bearer ${f.root.token}`)
    .send({
      gameId: f.game.id,
      inactiveDays: 60,
      warningDays: 14,
      reason: 'Configure measured activity and warning windows',
    })
    .expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 1,
    action: 'publish',
    reason: 'Publish inactivity protection rehearsal',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 2,
    action: 'open',
    reason: 'Open inactivity protection rehearsal',
  }).expect(200);
  const application = (
    await p09Post(f.players[0].token, 'apply', {
      id: f.event.id,
      teamId: f.teams[0].id,
      rosterUserIds: [f.players[0].userId],
    }).expect(200)
  ).body as { id: string };
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: application.id,
    action: 'accept',
    reason: 'Protect an accepted competition obligation',
  }).expect(200);
  const ids = f.teams.map((t) => t.id);
  await database.db.execute(
    sql`update teams set created_at=clock_timestamp()-interval '90 days' where id in (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`,`,
    )})`,
  );
  await database.db.execute(
    sql`update team_activity set occurred_at=clock_timestamp()-interval '80 days' where team_id in (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`,`,
    )})`,
  );
  const lifecycle = app.get(LifecycleService);
  await lifecycle.sweep();
  await lifecycle.sweep();
  const [protectedTeam] = await database.db
    .select()
    .from(schema.teams)
    .where(eq(schema.teams.id, f.teams[0].id));
  assert.equal(protectedTeam.state, 'active');
  const [warned] = await database.db
    .select()
    .from(schema.teams)
    .where(eq(schema.teams.id, f.teams[1].id));
  assert.equal(warned.state, 'at_risk');
  const warnings = await database.db
    .select()
    .from(schema.inactivityCases)
    .where(eq(schema.inactivityCases.teamId, warned.id));
  assert.equal(warnings.length, 1);
  await database.db
    .update(schema.inactivityCases)
    .set({ responseDeadline: new Date(Date.now() - 1000) })
    .where(eq(schema.inactivityCases.id, warnings[0].id));
  await lifecycle.sweep();
  const [inactive] = await database.db
    .select()
    .from(schema.teams)
    .where(eq(schema.teams.id, warned.id));
  assert.equal(inactive.state, 'inactive');
  await request(app.getHttpServer())
    .get(`/api/v1/lifecycle/history/${warned.id}`)
    .expect(200);
  const command = (token: string) =>
    request(app.getHttpServer())
      .post('/api/v1/lifecycle/command')
      .set('Authorization', `Bearer ${token}`)
      .send({
        teamId: warned.id,
        action: 'reactivate',
        reason: 'Resume competition using the existing permanent team identity',
      });
  await command(f.players[2].token).expect(403);
  await database.db
    .update(schema.games)
    .set({ activeTeamCapacity: 1 })
    .where(eq(schema.games.id, f.game.id));
  await command(f.players[1].token).expect(409);
  await database.db
    .update(schema.games)
    .set({ activeTeamCapacity: 10 })
    .where(eq(schema.games.id, f.game.id));
  await command(f.players[1].token).expect(200);
  const members = await database.db
    .select()
    .from(schema.teamMembers)
    .where(eq(schema.teamMembers.teamId, warned.id));
  assert.equal(members.length, 1);
});

void test('P10 multiple waiting offers preserve FIFO reservations and allow concurrent owner acceptance', async () => {
  const f = await p09Setup();
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 1,
    action: 'publish',
    reason: 'Publish multiple waiting offer rehearsal',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 2,
    action: 'open',
    reason: 'Open reviewed team applications',
  }).expect(200);
  const apps = [] as { id: string }[];
  for (let n = 0; n < 2; n++) {
    apps.push(
      (
        await p09Post(f.players[n].token, 'apply', {
          id: f.event.id,
          teamId: f.teams[n].id,
          rosterUserIds: [f.players[n].userId],
        }).expect(200)
      ).body as { id: string },
    );
    await p09Post(f.root.token, 'admission', {
      id: f.event.id,
      applicationId: apps[n].id,
      action: 'waitlist',
      reason: 'Record ordered eligible waiting applicant',
    }).expect(200);
  }
  for (const a of apps)
    await p09Post(f.root.token, 'admission', {
      id: f.event.id,
      applicationId: a.id,
      action: 'offer',
      reason: 'Reserve an available slot for the next waiting team',
    }).expect(200);
  const offers = await database.db
    .select()
    .from(schema.waitingListOffers)
    .where(eq(schema.waitingListOffers.tournamentId, f.event.id))
    .orderBy(schema.waitingListOffers.offeredAt);
  assert.equal(offers.length, 2);
  await database.db
    .update(schema.waitingListOffers)
    .set({ expiresAt: new Date(Date.now() + 30 * 60000) })
    .where(eq(schema.waitingListOffers.tournamentId, f.event.id));
  await app.get(NotificationsService).reconcile();
  await app.get(NotificationsService).reconcile();
  const reminders = await database.db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.tournamentId, f.event.id),
        eq(schema.notifications.type, 'waiting.offer_deadline'),
      ),
    );
  assert.equal(reminders.length, 2);
  assert.deepEqual(
    reminders.map((n) => n.userId).sort(),
    f.players
      .slice(0, 2)
      .map((p) => p.userId)
      .sort(),
  );
  const capacityNotices = await database.db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.tournamentId, f.event.id),
        eq(schema.notifications.type, 'competition.capacity_reached'),
      ),
    );
  assert.equal(capacityNotices.length, 2);
  const waiting = await database.db
    .select()
    .from(schema.waitingListEntries)
    .where(eq(schema.waitingListEntries.tournamentId, f.event.id));
  await Promise.all(
    f.players.slice(0, 2).map((p, n) =>
      p09Post(p.token, 'admission', {
        id: f.event.id,
        offerId: offers.find(
          (o) =>
            o.waitingListEntryId ===
            waiting.find((w) => w.applicationId === apps[n].id)!.id,
        )!.id,
        action: 'offer_accept',
        reason: 'Accept the ordered reserved competition slot',
      }).expect(200),
    ),
  );
  const entries = await database.db
    .select()
    .from(schema.entries)
    .where(eq(schema.entries.tournamentId, f.event.id));
  assert.equal(entries.length, 2);
  await p09Post(f.players[0].token, 'admission', {
    id: f.event.id,
    applicationId: apps[0].id,
    action: 'withdraw',
    reason: 'Withdraw before participant locks',
  }).expect(200);
  await p09Post(f.players[0].token, 'admission', {
    id: f.event.id,
    applicationId: apps[0].id,
    action: 'withdraw',
    reason: 'Repeated withdrawal must not duplicate effects',
  }).expect(409);
});
void test('P10 deadline closure preserves timely applications and audits reopening before the draw', async () => {
  const f = await p09Setup();
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 1,
    action: 'publish',
    reason: 'Publish deadline lifecycle rehearsal',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 2,
    action: 'open',
    reason: 'Open deadline lifecycle rehearsal',
  }).expect(200);
  const appId = (
    (
      await p09Post(f.players[0].token, 'apply', {
        id: f.event.id,
        teamId: f.teams[0].id,
        rosterUserIds: [f.players[0].userId],
      }).expect(200)
    ).body as { id: string }
  ).id;
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: 3,
    action: 'adjust',
    closesAt: new Date(Date.now() - 1000).toISOString(),
    reason: 'Apply the reviewed early application deadline',
  }).expect(200);
  await app.get(CompetitionsService).closeDueRegistration();
  await app.get(CompetitionsService).closeDueRegistration();
  const [closed] = await database.db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.id, f.event.id));
  assert.equal(closed.state, 'registration_closed');
  await p09Post(f.players[1].token, 'apply', {
    id: f.event.id,
    teamId: f.teams[1].id,
    rosterUserIds: [f.players[1].userId],
  }).expect(409);
  await p09Post(f.root.token, 'admission', {
    id: f.event.id,
    applicationId: appId,
    action: 'accept',
    reason: 'A timely application remains eligible for review',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: closed.version,
    action: 'adjust',
    closesAt: new Date(Date.now() + 3600000).toISOString(),
    reason: 'Extend the reviewed application window before locks',
  }).expect(200);
  await p09Post(f.root.token, 'transition', {
    id: f.event.id,
    version: closed.version + 1,
    action: 'open',
    reason: 'Reopen registration after an authorised deadline extension',
  }).expect(200);
  await p09Post(f.players[1].token, 'apply', {
    id: f.event.id,
    teamId: f.teams[1].id,
    rosterUserIds: [f.players[1].userId],
  }).expect(200);
  await app.get(NotificationsService).reconcile();
  await app.get(NotificationsService).reconcile();
  const deadlineNotices = await database.db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.tournamentId, f.event.id),
        eq(schema.notifications.type, 'competition.deadline'),
      ),
    );
  assert.ok(deadlineNotices.length > 0);
  assert.equal(
    new Set(deadlineNotices.map((n) => n.userId)).size,
    deadlineNotices.length,
  );
});
void test('P18 private media retention honours competition review holds and deletes only expired audit files', async () => {
  const f = await p15Setup();
  const storage = app.get(StorageService);
  const media = await storage.put(
    { userId: f.root.userId, capabilities: new Set(['media:write']) },
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    'image/png',
  );
  await database.db.insert(schema.auditMaterials).values({
    resultRevisionId: f.result.id,
    mediaObjectId: media.id,
    attachedBy: f.root.userId,
  });
  await database.db
    .update(schema.tournaments)
    .set({ state: 'completed', closedAt: new Date(Date.now() - 31 * 86400000) })
    .where(eq(schema.tournaments.id, f.event.id));
  const [review] = await database.db
    .insert(schema.disputes)
    .values({
      matchId: f.match.id,
      tournamentId: f.event.id,
      resultRevisionId: f.result.id,
      raisedBy: f.root.userId,
      reason: 'Preserve private material for the active result appeal',
      deadlineAt: new Date(Date.now() + 3600000),
    })
    .returning();
  await storage.purgeExpiredAudit();
  assert.equal(
    (
      await database.db
        .select()
        .from(schema.mediaObjects)
        .where(eq(schema.mediaObjects.id, media.id))
    )[0].deletedAt,
    null,
  );
  await storage.get(
    { userId: f.root.userId, capabilities: new Set() },
    media.id,
  );
  await database.db
    .update(schema.disputes)
    .set({ state: 'resolved' })
    .where(eq(schema.disputes.id, review.id));
  await storage.purgeExpiredAudit();
  assert.ok(
    (
      await database.db
        .select()
        .from(schema.mediaObjects)
        .where(eq(schema.mediaObjects.id, media.id))
    )[0].deletedAt,
  );
  await assert.rejects(
    storage.get({ userId: f.root.userId, capabilities: new Set() }, media.id),
  );
  const [history] = await database.db
    .select()
    .from(schema.resultRevisions)
    .where(eq(schema.resultRevisions.id, f.result.id));
  assert.equal(history.state, 'verified');
});

void test('local duel setup requires verified staff and opens one event across concurrent clicks', async () => {
  const previous = process.env.LOCAL_TOURNAMENT_SETUP;
  const staff = await staffAccount(['admin:access', 'staff:manage']);
  await database.db
    .update(schema.users)
    .set({ profileCompletedAt: new Date() })
    .where(eq(schema.users.id, staff.userId));
  const setup = () =>
    request(app.getHttpServer())
      .post('/api/v1/competitions/local-setup')
      .set('Authorization', `Bearer ${staff.token}`)
      .send({});
  try {
    delete process.env.LOCAL_TOURNAMENT_SETUP;
    await setup().expect(404);
    process.env.LOCAL_TOURNAMENT_SETUP = '1';
    await setup().expect(403);
    const challenge = await staff.options();
    await staff
      .verifyStaff(
        challenge.challengeId,
        staff.assertion(challenge.options.challenge),
      )
      .expect(200);
    await setup().expect(409);
    const [game] = await database.db
      .insert(schema.games)
      .values({
        slug: 'lan-duel',
        name: 'LAN Duel',
        rosterMin: 1,
        rosterMax: 1,
        lineupSize: 1,
        requiredActiveMembers: 1,
        publishedAt: new Date(),
        policy: {
          catalogueVersion: 1,
          formats: ['single_elimination'],
          substitutes: 0,
          inviteHours: 168,
          transferHours: 24,
        },
      })
      .returning();
    await database.db.insert(schema.eligibilityPolicies).values({
      gameId: game.id,
      revision: 1,
      createdBy: staff.userId,
      requirements: REQUIREMENTS,
      publishedAt: new Date(),
    });
    const [first, second] = await Promise.all([setup(), setup()]);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(second.body, first.body);
    const created: unknown = first.body;
    assert.ok(
      created &&
        typeof created === 'object' &&
        'id' in created &&
        'state' in created,
    );
    assert.equal(created.state, 'registration_open');
    const eventId = created.id;
    assert.ok(typeof eventId === 'string');
    const events = await database.db
      .select()
      .from(schema.tournaments)
      .where(eq(schema.tournaments.gameId, game.id));
    assert.equal(events.length, 1);
    assert.equal(events[0].capacity, 2);
    assert.equal(events[0].version, 3);
    // The first team's application can outlive the original rehearsal window.
    const advance = () =>
      request(app.getHttpServer())
        .post('/api/v1/competitions/local-fixture')
        .set('Authorization', `Bearer ${staff.token}`)
        .send({});
    for (const name of ['Falcon', 'Zanta']) {
      const waiting = await advance().expect(200);
      const progress: unknown = waiting.body;
      assert.ok(
        progress && typeof progress === 'object' && 'missing' in progress,
      );
      assert.ok(
        Array.isArray(progress.missing) && progress.missing.includes(name),
      );
      const player = await p07Player(game.id);
      const team = await p07Team(player, game.id, name);
      await request(app.getHttpServer())
        .post('/api/v1/competitions/apply')
        .set('Authorization', `Bearer ${player.token}`)
        .send({
          id: eventId,
          teamId: team.id,
          rosterUserIds: [player.userId],
        })
        .expect(200);
    }
    const elapsed = new Date(Date.now() - 60000);
    await database.db
      .update(schema.tournaments)
      .set({
        state: 'registration_closed',
        registrationClosesAt: elapsed,
        participantLockAt: elapsed,
        startsAt: elapsed,
      })
      .where(eq(schema.tournaments.id, eventId));
    await setup().expect(200);
    const [ready, retry] = await Promise.all([advance(), advance()]);
    assert.equal(ready.status, 200, JSON.stringify(ready.body));
    const scheduled: unknown = ready.body;
    assert.ok(
      scheduled && typeof scheduled === 'object' && 'matchId' in scheduled,
    );
    assert.ok(typeof scheduled.matchId === 'string');
    assert.deepEqual(retry.body, ready.body);
    const matches = await database.db
      .select()
      .from(schema.matches)
      .where(eq(schema.matches.tournamentId, eventId));
    assert.equal(matches.length, 1);
    const [rescheduled] = await database.db
      .select()
      .from(schema.tournaments)
      .where(eq(schema.tournaments.id, eventId));
    assert.ok(rescheduled.startsAt > elapsed);
    assert.equal(
      matches[0].scheduledAt?.getTime(),
      rescheduled.startsAt.getTime(),
    );
  } finally {
    if (previous === undefined) delete process.env.LOCAL_TOURNAMENT_SETUP;
    else process.env.LOCAL_TOURNAMENT_SETUP = previous;
  }
});

void test('connected knockout finish authenticates the fixture, replays a draw and publishes one decisive revision', async () => {
  const f = await p11Setup();
  const draw = (
    await p11Post(f.root.token, 'draft', {
      tournamentId: f.event.id,
      method: 'random',
      order: [],
      revision: 0,
      reason: 'Prepare the connected knockout fixture',
    }).expect(200)
  ).body as { id: string; revision: number };
  await p11Post(f.root.token, 'publish', {
    tournamentId: f.event.id,
    drawId: draw.id,
    revision: draw.revision,
    reason: 'Publish the connected fixture draw',
  }).expect(200);
  const {
    rows: [fixture],
  } = await pool.query<{ id: string; teams: string[] }>(
    'select p.match_id as id,array_agg(e.team_id order by p.position) teams from match_participants p join entries e on e.id=p.entry_id where p.tournament_id=$1 group by p.match_id having count(*)=2 limit 1',
    [f.event.id],
  );
  const secret = randomUUID() + randomUUID();
  await database.db.insert(schema.gameResultSources).values({
    matchId: fixture.id,
    tournamentId: f.event.id,
    publisherId: f.root.userId,
    signingKey: signingKey(secret),
  });
  const finish = (
    body: object,
    key: string = secret,
    at = Math.floor(Date.now() / 1000),
  ) => {
    const raw = JSON.stringify(body);
    const signature = createHmac(
      'sha256',
      createHash('sha256').update(key).digest(),
    )
      .update(`${at}.${raw}`)
      .digest('hex');
    return request(app.getHttpServer())
      .post('/api/v1/matches/' + fixture.id + '/game-events/finish')
      .set('Content-Type', 'application/json')
      .set('X-Game-Timestamp', String(at))
      .set('X-Game-Signature', signature)
      .send(raw);
  };
  const tied = {
    eventId: randomUUID(),
    teams: fixture.teams,
    outcome: 'draw',
    scores: [0, 0],
    detail: { remainingLives: [0, 0] },
  };
  await finish(tied, 'unassigned-secret-unassigned-secret').expect(401);
  await finish(tied, secret, Math.floor(Date.now() / 1000) - 301).expect(401);
  await request(app.getHttpServer())
    .post('/api/v1/matches/' + fixture.id + '/game-events/finish')
    .set('Content-Type', 'application/json')
    .set('X-Game-Timestamp', String(Math.floor(Date.now() / 1000)))
    .set('X-Game-Signature', '00'.repeat(32))
    .send(JSON.stringify(tied))
    .expect(401);
  // A signature covers the exact bytes: whitespace changes invalidate it.
  const at = Math.floor(Date.now() / 1000);
  await request(app.getHttpServer())
    .post('/api/v1/matches/' + fixture.id + '/game-events/finish')
    .set('Content-Type', 'application/json')
    .set('X-Game-Timestamp', String(at))
    .set(
      'X-Game-Signature',
      createHmac('sha256', createHash('sha256').update(secret).digest())
        .update(`${at}.${JSON.stringify(tied)}`)
        .digest('hex'),
    )
    .send(JSON.stringify(tied, null, 1))
    .expect(401);
  await finish(tied).expect(409);
  await pool.query(
    "update matches set started_at=now(),state='in_progress' where id=$1",
    [fixture.id],
  );
  await finish({ ...tied, teams: [...fixture.teams].reverse() }).expect(409);
  await finish({ ...tied, scores: [-1, 0] }).expect(400);
  await finish({ ...tied, stocks: [0, 0] }).expect(400);
  await finish({ ...tied, detail: { log: 'x'.repeat(4001) } }).expect(400);
  // Reviews elsewhere in the tournament do not hold this fixture.
  const {
    rows: [other],
  } = await pool.query<{ id: string }>(
    'select id from matches where tournament_id=$1 and id<>$2 and not exists(select 1 from draw_slots d where d.match_id=$2 and d.source_match_id=matches.id) and not exists(select 1 from draw_slots d where d.match_id=matches.id and d.source_match_id=$2) limit 1',
    [f.event.id, fixture.id],
  );
  const dispute = (matchId: string) =>
    pool.query<{ id: string }>(
      "insert into disputes(match_id,tournament_id,raised_by,reason,deadline_at) values($1,$2,$3,'Scoping rehearsal dispute',now()+interval '1 day') returning id",
      [matchId, f.event.id, f.root.userId],
    );
  const unrelated = (await dispute(other.id)).rows[0].id;
  assert.equal(
    ((await finish(tied).expect(200)).body as { status: string }).status,
    'replay_required',
  );
  assert.equal(
    (
      await pool.query<{ state: string }>(
        'select state from matches where id=$1',
        [fixture.id],
      )
    ).rows[0].state,
    'in_progress',
  );
  const decisive = {
    ...tied,
    eventId: randomUUID(),
    outcome: 'second',
    scores: [0, 2],
    detail: { remainingLives: [0, 2] },
  };
  const own = (await dispute(fixture.id)).rows[0].id;
  await finish(decisive).expect(409);
  await pool.query(
    "update disputes set state='withdrawn' where id = any($1::uuid[])",
    [[own, unrelated]],
  );
  const [first, retry] = await Promise.all([
    finish(decisive).expect(200),
    finish(decisive).expect(200),
  ]);
  assert.equal((first.body as { status: string }).status, 'published');
  assert.deepEqual(first.body, retry.body);
  // A replayed event ID, freshly signed, returns the original acknowledgement.
  assert.deepEqual((await finish(decisive).expect(200)).body, first.body);
  await finish({ ...decisive, scores: [0, 1] }).expect(409);
  await finish({ ...decisive, eventId: randomUUID() }).expect(409);
  assert.equal(
    ((await finish(tied).expect(200)).body as { status: string }).status,
    'replay_required',
  );
  const { rows } = await pool.query(
    "select p.position, r.observation_basis, s.score, s.metrics from result_revisions r join result_scores s on s.result_revision_id=r.id join match_participants p on p.id=s.participant_id where r.match_id=$1 and r.state='verified' and s.outcome='win'",
    [fixture.id],
  );
  assert.deepEqual(rows, [
    {
      position: 2,
      observation_basis: 'game_event',
      score: '2.000000',
      metrics: { detail: { remainingLives: [0, 2] } },
    },
  ]);
  const actors = await pool.query<{ actor_kind: string }>(
    "select distinct actor_kind from audit_events where tournament_id=$1 and action='result.progression_published'",
    [f.event.id],
  );
  assert.deepEqual(actors.rows, [{ actor_kind: 'system' }]);
  // Replays inherit the fixture's connected source.
  const results = app.get(ResultsService);
  const replays = await database.db.transaction((tx) =>
    results.replayDescendants(
      tx,
      { userId: f.root.userId, capabilities: new Set() },
      f.event.id,
      [fixture.id],
      'Replay the connected fixture after review',
    ),
  );
  const [copied] = await database.db
    .select()
    .from(schema.gameResultSources)
    .where(eq(schema.gameResultSources.matchId, replays[fixture.id]));
  assert.equal(copied.signingKey, signingKey(secret));
  assert.equal(copied.publisherId, f.root.userId);
  assert.equal(copied.connected, true);
});

void test('public routes treat an expired bearer token as anonymous', async () => {
  const user = await account();
  await database.db
    .update(schema.authSessions)
    .set({ expiresAt: new Date(0) })
    .where(eq(schema.authSessions.tokenHash, hash(user.token)));
  await request(app.getHttpServer())
    .get('/api/v1/public/tournaments')
    .auth(user.token, { type: 'bearer' })
    .expect(200);
  await request(app.getHttpServer())
    .get('/api/v1/health')
    .auth('not-a-token', { type: 'bearer' })
    .expect((r) => assert.notEqual(r.status, 401));
  await request(app.getHttpServer())
    .get('/api/v1/results/work/' + randomUUID())
    .auth(user.token, { type: 'bearer' })
    .expect(401);
});
