import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { after, before, test } from 'node:test';
import {
  createPublicKey,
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
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureHttp } from '../src/common/http';
import { DatabaseService } from '../lib/db/database.service';
import { migrationsFolder } from '../lib/db/paths';
import * as schema from '../lib/db/schema';
import { AuthService, hash } from '../src/auth/auth.service';
import {
  TurnkeyGateway,
  type ClientSignature,
  SOLANA_ACCOUNT,
} from '../src/auth/turnkey.gateway';

// The database, Nest controllers, DTOs, session guards and key-possession proofs
// are real. Only the Turnkey network boundary is replaced in this test module.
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
      authenticators: [],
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
let auth: AuthService;
let database: DatabaseService;
const provider = new ProviderFixture();
before(async () => {
  const address = new URL(process.env.DATABASE_URL ?? '');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname));
  assert.notEqual(process.env.NODE_ENV, 'production');
  process.env.NODE_ENV = 'test';
  process.env.STORAGE_DRIVER = 'local';
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(drizzle(pool), { migrationsFolder });
  const fixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(TurnkeyGateway)
    .useValue(provider)
    .compile();
  app = fixture.createNestApplication();
  configureHttp(app);
  await app.init();
  auth = app.get(AuthService);
  database = app.get(DatabaseService);
});
after(async () => {
  if (app) await app.close();
  if (pool) await pool.end();
});

async function verified(
  email = `${randomUUID()}@example.com`,
  key = browserKey(),
  recovery = false,
) {
  const started = await request(app.getHttpServer())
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
async function account() {
  const flow = await verified();
  const result = await flow.finish().expect(200);
  return {
    ...flow,
    ...(result.body as {
      token: string;
      expiresAt: string;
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
  const denied = await recovery.finish().expect(403);
  assert.ok(JSON.stringify(denied.body).includes('two approvals'));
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
      assert.ok(created.userId);
      assert.equal((await service.me(created.token)).wallet.state, 'ready');
    } finally {
      await singlePool.end();
    }
  },
);
