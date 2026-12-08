import { strict as assert } from 'node:assert';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as s from '../lib/db/schema';
import { migrationsFolder } from '../lib/db/paths';
import type { DatabaseService } from '../lib/db/database.service';
import type { AccessService } from '../src/access/access.service';
import { WorkService, isolated } from '../src/infrastructure/work.service';
import {
  EmailGateway,
  NotificationsService,
} from '../src/notifications/notifications.service';

const client = new PGlite();
const db = drizzle(client, { schema: s });
const database = { db } as unknown as DatabaseService;
const work = new WorkService(database);

before(async () => {
  await migrate(db, { migrationsFolder });
});
after(async () => {
  await client.close();
});

void test('a running handler keeps its lease and settles once', async () => {
  const key = randomUUID();
  await db.transaction((tx) => work.enqueue(tx as never, 'test.slow', key, {}));
  let competing: unknown = 'unset';
  const ran = await work.runOne(
    'heartbeat',
    {
      'test.slow': async () => {
        await new Promise((r) => setTimeout(r, 700));
        competing = await work.claim('competitor', 300);
      },
    },
    300,
  );
  assert.equal(ran, true);
  assert.equal(competing, undefined);
  const [job] = await db
    .select()
    .from(s.backgroundJobs)
    .where(eq(s.backgroundJobs.dedupeKey, key));
  assert.equal(job.state, 'succeeded');
  assert.equal(job.attempts, 1);
});

void test('settle succeeds with a matching token after the lease lapses', async () => {
  const key = randomUUID();
  await db.transaction((tx) => work.enqueue(tx as never, 'test.late', key, {}));
  const job = await work.claim('late', 100);
  assert.ok(job);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await work.settle(job, true), true);
});

void test('a failing worker step is logged and later steps still run', async () => {
  const logs: string[] = [];
  const order: string[] = [];
  assert.equal(
    await isolated(
      'broken',
      () => Promise.reject(new Error('boom')),
      (m) => logs.push(m),
    ),
    false,
  );
  assert.equal(
    await isolated('next', () => Promise.resolve(order.push('next'))),
    true,
  );
  assert.deepEqual(order, ['next']);
  assert.match(logs[0], /broken failed: boom/);
});

void test('non-essential email is opt-in and old notifications are not rescanned', async () => {
  const users = await db
    .insert(s.users)
    .values([{ displayName: 'Quiet' }, { displayName: 'Opted in' }])
    .returning();
  const [quiet, keen] = users;
  await db.insert(s.notificationPreferences).values({
    userId: keen.id,
    channel: 'email',
    type: '*',
    enabled: true,
  });
  const rows = await db
    .insert(s.notifications)
    .values([
      {
        userId: quiet.id,
        type: 'competition.registration_open',
        payload: {},
        dedupeKey: 'a',
      },
      {
        userId: quiet.id,
        type: 'team.invited',
        essential: true,
        payload: {},
        dedupeKey: 'b',
      },
      {
        userId: keen.id,
        type: 'competition.registration_open',
        payload: {},
        dedupeKey: 'c',
      },
      {
        userId: keen.id,
        type: 'team.invited',
        essential: true,
        payload: {},
        dedupeKey: 'd',
        createdAt: new Date(Date.now() - 2 * 86400000),
      },
    ])
    .returning();
  // A reopened event reuses the same per-event key and is ignored.
  const again = await db
    .insert(s.notifications)
    .values({
      userId: quiet.id,
      type: 'competition.registration_open',
      payload: {},
      dedupeKey: 'a',
    })
    .onConflictDoNothing()
    .returning();
  assert.equal(again.length, 0);
  const email = new EmailGateway();
  email.configured = () => false;
  await new NotificationsService(
    database,
    {} as AccessService,
    email,
  ).reconcile();
  const deliveries = await db.select().from(s.notificationDeliveries);
  const delivered = new Set(deliveries.map((d) => d.notificationId));
  assert.deepEqual(
    rows.map((r) => delivered.has(r.id)),
    [false, true, true, false],
  );
});
