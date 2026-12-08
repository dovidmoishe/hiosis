import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { before, after, test } from 'node:test';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { eq } from 'drizzle-orm';
import { Test } from '@nestjs/testing';
import { Controller, Post, Body, Param, ParseUUIDPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { IsString, Length } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types';
import { CompetitionsService } from '../src/competitions/competitions.service';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../lib/db/database.service';
import { WorkService } from '../src/infrastructure/work.service';
import { configureHttp } from '../src/common/http';
import { VERIFIED_PRINCIPAL } from '../src/common/principal';
import type { PrincipalRequest } from '../src/common/principal';
import * as schema from '../lib/db/schema';
import { migrationsFolder } from '../lib/db/paths';

class ProbeDto {
  @IsString() @Length(1, 30) name!: string;
}
@Controller('test-contract')
class ProbeController {
  @Post(':id') post(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ProbeDto,
  ) {
    return { id, name: body.name };
  }
}

let app: INestApplication<App>;
let work: WorkService;
let database: DatabaseService;
let pool: Pool;
let actorId: string;
let otherId: string;

before(async () => {
  assert.ok(
    process.env.DATABASE_URL,
    'DATABASE_URL is required for real PostgreSQL integration tests',
  );
  const address = new URL(process.env.DATABASE_URL);
  assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname),
    'Server tests are restricted to loopback databases',
  );
  assert.notEqual(process.env.NODE_ENV, 'production');
  process.env.NODE_ENV = 'test';
  process.env.STORAGE_DRIVER = 'local';
  process.env.STORAGE_DIRECTORY = await mkdtemp(
    resolve('../../.local/test-media-'),
  );
  pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder });
  await migrate(db, { migrationsFolder });
  [actorId, otherId] = [randomUUID(), randomUUID()];
  await db.insert(schema.users).values([
    { id: actorId, displayName: 'Integration owner' },
    { id: otherId, displayName: 'Other owner' },
  ]);
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [ProbeController],
  }).compile();
  app = fixture.createNestApplication();
  configureHttp(app);
  // This server-only identity adapter exists only in this test. No runtime login bypass.
  app.use((req: PrincipalRequest, _res: unknown, next: () => void) => {
    const actor = req.header('x-test-identity');
    if (actor === 'owner')
      req[VERIFIED_PRINCIPAL] = {
        userId: actorId,
        capabilities: new Set(['media:write']),
      };
    if (actor === 'other')
      req[VERIFIED_PRINCIPAL] = {
        userId: otherId,
        capabilities: new Set(['media:write']),
      };
    if (actor === 'staff')
      req[VERIFIED_PRINCIPAL] = {
        userId: actorId,
        capabilities: new Set(['operations:read']),
      };
    next();
  });
  await app.init();
  work = app.get(WorkService);
  database = app.get(DatabaseService);
});
after(async () => {
  if (app) await app.close();
  if (pool) await pool.end();
});

void test('real database readiness, UTC response, CORS, and request correlation', async () => {
  const response = await request(app.getHttpServer())
    .get('/api/v1/health/ready')
    .set('Origin', 'http://localhost:3000')
    .expect(200);
  assert.equal((response.body as { status: string }).status, 'ready');
  assert.equal(
    response.headers['access-control-allow-origin'],
    'http://localhost:3000',
  );
  assert.match((response.body as { timestamp: string }).timestamp, /Z$/);
  assert.ok(response.headers['x-request-id']);
  const denied = await request(app.getHttpServer())
    .get('/api/v1/health/live')
    .set('Origin', 'https://untrusted.example');
  assert.equal(denied.headers['access-control-allow-origin'], undefined);
});
void test('global validation rejects extra fields and invalid UUIDs with consistent errors', async () => {
  const id = randomUUID();
  await request(app.getHttpServer())
    .post(`/api/v1/test-contract/${id}`)
    .send({ name: 'Valid' })
    .expect(201);
  const response = await request(app.getHttpServer())
    .post(`/api/v1/test-contract/${id}`)
    .send({ name: 'Valid', admin: true })
    .expect(400);
  assert.equal(
    (response.body as { error: { code: string } }).error.code,
    'HTTP_400',
  );
  assert.equal(
    (response.body as { error: { requestId: string } }).error.requestId,
    response.headers['x-request-id'],
  );
  await request(app.getHttpServer())
    .post('/api/v1/test-contract/not-a-uuid')
    .send({ name: 'Valid' })
    .expect(400);
});
void test('private media requires a server principal and rejects cross-owner reads', async () => {
  const pdf = Buffer.from('%PDF-1.4\nlocal test');
  await request(app.getHttpServer())
    .post('/api/v1/media')
    .set('Content-Type', 'application/pdf')
    .send(pdf)
    .expect(401);
  await request(app.getHttpServer())
    .post('/api/v1/media')
    .set('x-user-id', actorId)
    .set('Content-Type', 'application/pdf')
    .send(pdf)
    .expect(401);
  const result = await request(app.getHttpServer())
    .post('/api/v1/media')
    .set('x-test-identity', 'owner')
    .set('Content-Type', 'application/pdf')
    .send(pdf)
    .expect(201);
  await request(app.getHttpServer())
    .get(`/api/v1/media/${(result.body as { id: string }).id}`)
    .expect(401);
  await request(app.getHttpServer())
    .get(`/api/v1/media/${(result.body as { id: string }).id}`)
    .set('x-test-identity', 'other')
    .expect(403);
  const read = await request(app.getHttpServer())
    .get(`/api/v1/media/${(result.body as { id: string }).id}`)
    .set('x-test-identity', 'owner')
    .expect(200);
  assert.match(read.headers['content-disposition'], /^attachment/);
  await request(app.getHttpServer())
    .post('/api/v1/media')
    .set('x-test-identity', 'owner')
    .set('Content-Type', 'image/png')
    .send(Buffer.from('not an image'))
    .expect(400);
});
void test('idempotent transactions preserve one audit/job effect and reject changed payloads', async () => {
  const key = randomUUID(),
    effect = randomUUID(),
    resource = randomUUID();
  let calls = 0;
  const action = async (
    tx: Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0],
  ) => {
    calls++;
    await work.audit(tx, {
      actorId,
      actorKind: 'user',
      action: 'test.created',
      resourceType: 'test',
      resourceId: resource,
      requestId: randomUUID(),
      reason: 'Integration check',
      after: {
        password: 'never store this',
        nested: { token: 'secret' },
        publicValue: 'kept',
      },
    });
    await work.enqueue(tx, 'system.noop', effect, {});
    return { resource };
  };
  const [a, b] = await Promise.all([
    work.once(actorId, 'test.create', key, { a: 1, b: 2 }, action),
    work.once(actorId, 'test.create', key, { b: 2, a: 1 }, action),
  ]);
  assert.deepEqual(a, b);
  assert.equal(calls, 1);
  await assert.rejects(
    work.once(actorId, 'test.create', key, { a: 2 }, action),
  );
  const rows = await database.db
    .select()
    .from(schema.auditEvents)
    .where(eq(schema.auditEvents.resourceId, resource));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].after?.password, '[redacted]');
  assert.equal(rows[0].after?.publicValue, 'kept');
});
void test('job visibility requires staff authority and excludes private payloads', async () => {
  await request(app.getHttpServer()).get('/api/v1/operations/jobs').expect(401);
  await request(app.getHttpServer())
    .get('/api/v1/operations/jobs')
    .set('x-test-identity', 'owner')
    .expect(403);
  const result = await request(app.getHttpServer())
    .get('/api/v1/operations/jobs?limit=2&offset=0')
    .set('x-test-identity', 'staff')
    .expect(200);
  const body = result.body as { items: Record<string, unknown>[] };
  assert.ok(body.items.length <= 2);
  assert.ok(
    body.items.every((item) => !('payload' in item) && !('lockedBy' in item)),
  );
  await request(app.getHttpServer())
    .get('/api/v1/operations/jobs?limit=101')
    .set('x-test-identity', 'staff')
    .expect(400);
});
void test('failed transactions roll back audit/outbox/idempotency state', async () => {
  const key = randomUUID(),
    effect = randomUUID();
  await assert.rejects(
    work.once(actorId, 'test.rollback', key, {}, async (tx) => {
      await work.enqueue(tx, 'system.noop', effect, {});
      throw new Error('Simulated failure');
    }),
  );
  assert.equal(
    (
      await database.db
        .select()
        .from(schema.backgroundJobs)
        .where(eq(schema.backgroundJobs.dedupeKey, effect))
    ).length,
    0,
  );
  assert.deepEqual(
    await work.once(actorId, 'test.rollback', key, {}, () =>
      Promise.resolve({ recovered: true }),
    ),
    { recovered: true },
  );
});
void test('competing workers claim different jobs and stale leases cannot acknowledge reclaimed work', async () => {
  const jobs = [randomUUID(), randomUUID()];
  await database.db.transaction(async (tx) => {
    for (const key of jobs) await work.enqueue(tx, 'system.noop', key, {});
  });
  // Drain earlier test jobs first; all fixtures are harmless system.noop records.
  while (
    await work.runOne('drain', { 'system.noop': () => Promise.resolve() })
  ) {
    /* Finish prior harmless fixture jobs before the competing claims. */
  }
  await database.db.transaction(async (tx) => {
    for (const key of [randomUUID(), randomUUID()])
      await work.enqueue(tx, 'system.noop', key, {});
  });
  const [a, b] = await Promise.all([work.claim('first'), work.claim('second')]);
  assert.ok(a);
  assert.ok(b);
  assert.notEqual(a.id, b.id);
  await database.db
    .update(schema.backgroundJobs)
    .set({ leaseExpiresAt: new Date(Date.now() - 1000) })
    .where(eq(schema.backgroundJobs.id, a.id));
  const replacement = await work.claim('replacement');
  assert.ok(replacement);
  assert.equal(replacement.id, a.id);
  assert.equal(await work.settle(a, true), false);
  assert.equal(await work.settle(replacement, true), true);
  assert.equal(await work.settle(b, true), true);
});
void test('retry exhaustion becomes visible and API errors do not expose database details', async () => {
  const [job] = await database.db
    .insert(schema.backgroundJobs)
    .values({
      type: 'test.failure',
      dedupeKey: randomUUID(),
      payload: {},
      maxAttempts: 1,
    })
    .returning();
  await work.runOne('failure', {
    'test.failure': () => Promise.reject(new Error('private payload')),
  });
  assert.equal(
    (
      await database.db
        .select()
        .from(schema.backgroundJobs)
        .where(eq(schema.backgroundJobs.id, job.id))
    )[0].state,
    'failed',
  );
  const original = database.db.execute.bind(
    database.db,
  ) as typeof database.db.execute;
  database.db.execute = () => {
    throw new Error('postgresql://secret:password@internal');
  };
  const response = await request(app.getHttpServer())
    .get('/api/v1/health/ready')
    .expect(503);
  assert.ok(!JSON.stringify(response.body).includes('password'));
  database.db.execute = original;
});

void test('market routes validate base units and require authentication before transaction preparation', async () => {
  const http = request(app.getHttpServer());
  await http.post('/api/v1/competitions/market-settings').send({}).expect(401);
  const path = '/api/v1/matches/' + randomUUID() + '/market';
  await http.get(path).expect(404);
  await http
    .post(path + '/position')
    .send({ walletAccountId: randomUUID() })
    .expect(401);
  await http
    .get(path + '/quote')
    .query({ side: 'yes', direction: 'buy', gross: '1.5' })
    .expect(400);
  await http
    .post(path + '/transaction')
    .send({})
    .expect(401);
  await http
    .post(path + '/teams/' + randomUUID() + '/wallet')
    .send({})
    .expect(401);
});

void test('fixture market settings require tournament authority and a budget covering the seed', async () => {
  const service = app.get(CompetitionsService);
  const [game] = await database.db
    .insert(schema.games)
    .values({
      slug: randomUUID(),
      name: 'Rehearsal',
      rosterMin: 1,
      rosterMax: 2,
      lineupSize: 1,
      requiredActiveMembers: 1,
      policy: {},
    })
    .returning();
  const tomorrow = new Date(Date.now() + 86400000);
  const [event] = await database.db
    .insert(schema.tournaments)
    .values({
      gameId: game.id,
      ownerId: actorId,
      category: 'community',
      name: 'Rehearsal',
      slug: randomUUID(),
      description: 'Integration test',
      capacity: 2,
      registrationOpensAt: new Date(),
      registrationClosesAt: tomorrow,
      participantLockAt: tomorrow,
      startsAt: tomorrow,
    })
    .returning();
  const actor = async (userId: string) => {
    const [identity] = await database.db
      .insert(schema.authIdentities)
      .values({
        userId,
        turnkeyOrganisationId: randomUUID(),
        turnkeyUserId: randomUUID(),
      })
      .returning();
    const [session] = await database.db
      .insert(schema.authSessions)
      .values({
        userId,
        identityId: identity.id,
        tokenHash: randomUUID(),
        providerSessionHash: randomUUID(),
        publicKey: randomUUID(),
        staffVerifiedUntil: tomorrow,
        expiresAt: tomorrow,
      })
      .returning();
    return { userId, sessionId: session.id, capabilities: new Set<string>() };
  };
  const owner = await actor(actorId),
    outsider = await actor(otherId);
  const settings = {
    id: event.id,
    enabled: true,
    leadHours: 72,
    seed: 10,
    budget: 20,
  };
  await assert.rejects(service.saveMarketSettings(outsider, settings), {
    status: 403,
  });
  assert.deepEqual(await service.saveMarketSettings(owner, settings), {
    enabled: true,
    leadHours: 72,
    seed: 10,
    budget: 20,
    committed: '0',
    issue: null,
    reviews: [],
  });
  await assert.rejects(
    service.saveMarketSettings(owner, { ...settings, budget: 5 }),
    { status: 400 },
  );
  await assert.rejects(
    service.saveMarketSettings(owner, {
      ...settings,
      seed: 101,
      budget: 5000,
    }),
    { status: 400 },
  );
  const saved = await service.saveMarketSettings(owner, {
    ...settings,
    enabled: false,
    leadHours: 48,
  });
  assert.equal(saved?.enabled, false);
});
