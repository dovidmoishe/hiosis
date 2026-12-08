import {
  ConflictException,
  Injectable,
  BadRequestException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';
import {
  auditEvents,
  backgroundJobs,
  idempotencyKeys,
} from '../../lib/db/schema';
import type { PolicyDocument } from '../../lib/db/schema';

type Transaction = Parameters<
  Parameters<DatabaseService['db']['transaction']>[0]
>[0];
type AuditInput = typeof auditEvents.$inferInsert;
type Job = typeof backgroundJobs.$inferSelect;
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object')
    return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const item = value as Record<string, unknown>;
  return `{${Object.keys(item)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(item[key])}`)
    .join(',')}}`;
}
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        /password|secret|token|private.?key|credential|room.?details|authorization/i.test(
          key,
        )
          ? '[redacted]'
          : redact(item),
      ]),
    );
  return value;
}

// Isolates one periodic worker step so a failure is logged and the loop keeps running.
export async function isolated(
  name: string,
  step: () => Promise<unknown>,
  log: (message: string) => void = (m) => console.error(m),
): Promise<boolean> {
  try {
    await step();
    return true;
  } catch (error) {
    log(
      `Worker step ${name} failed: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
    return false;
  }
}

@Injectable()
export class WorkService {
  constructor(private readonly database: DatabaseService) {}

  async audit(tx: Transaction, input: AuditInput): Promise<void> {
    await tx.insert(auditEvents).values({
      ...input,
      before: redact(input.before) as PolicyDocument | undefined,
      after: redact(input.after) as PolicyDocument | undefined,
    });
  }

  async enqueue(
    tx: Transaction,
    type: string,
    key: string,
    payload: PolicyDocument,
  ): Promise<void> {
    await tx
      .insert(backgroundJobs)
      .values({ type, dedupeKey: key, payload })
      .onConflictDoNothing({ target: backgroundJobs.dedupeKey });
  }

  async once(
    actorId: string,
    operation: string,
    key: string,
    input: unknown,
    action: (tx: Transaction) => Promise<PolicyDocument>,
  ): Promise<PolicyDocument> {
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(key))
      throw new BadRequestException('Invalid idempotency key');
    const hash = createHash('sha256').update(canonical(input)).digest('hex');
    return this.database.db.transaction(async (tx) => {
      // An expired key may be reused for a new request.
      await tx
        .delete(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.actorId, actorId),
            eq(idempotencyKeys.operation, operation),
            eq(idempotencyKeys.key, key),
            lte(idempotencyKeys.expiresAt, new Date()),
          ),
        );
      const inserted = await tx
        .insert(idempotencyKeys)
        .values({
          actorId,
          operation,
          key,
          requestHash: hash,
          expiresAt: new Date(Date.now() + 86_400_000),
        })
        .onConflictDoNothing()
        .returning();
      if (!inserted.length) {
        const [existing] = await tx
          .select()
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.actorId, actorId),
              eq(idempotencyKeys.operation, operation),
              eq(idempotencyKeys.key, key),
            ),
          )
          .for('update');
        if (
          !existing ||
          existing.requestHash !== hash ||
          existing.expiresAt <= new Date()
        )
          throw new ConflictException(
            'Idempotency key conflicts with this request',
          );
        if (existing.state === 'completed' && existing.response)
          return existing.response;
        throw new ConflictException('Operation is already processing');
      }
      const response = await action(tx);
      await tx
        .update(idempotencyKeys)
        .set({ state: 'completed', response })
        .where(eq(idempotencyKeys.id, inserted[0].id));
      return response;
    });
  }

  async claim(worker: string, leaseMs = 30_000): Promise<Job | undefined> {
    if (
      !/^[a-zA-Z0-9_-]{1,100}$/.test(worker) ||
      !Number.isInteger(leaseMs) ||
      leaseMs < 100 ||
      leaseMs > 300_000
    )
      throw new Error('Invalid worker lease');
    return this.database.db.transaction(async (tx) => {
      // Expired final leases must become visibly failed rather than disappear forever.
      await tx.execute(
        sql`update background_jobs set state='failed', locked_by=null, lease_expires_at=null, last_error_code='LEASE_EXHAUSTED' where state='running' and lease_expires_at <= now() and attempts >= max_attempts`,
      );
      const result = await tx.execute<{ id: string }>(
        sql`select id from background_jobs where attempts < max_attempts and ((state='pending' and run_after <= now()) or (state='running' and lease_expires_at <= now())) order by case when type='broadcast.stop' then 0 else 1 end,run_after,id for update skip locked limit 1`,
      );
      if (!result.rows[0]) return undefined;
      const token = `${worker}_${randomUUID()}`;
      const [job] = await tx
        .update(backgroundJobs)
        .set({
          state: 'running',
          lockedBy: token,
          leaseExpiresAt: new Date(Date.now() + leaseMs),
          attempts: sql`${backgroundJobs.attempts} + 1`,
          version: sql`${backgroundJobs.version} + 1`,
        })
        .where(eq(backgroundJobs.id, result.rows[0].id))
        .returning();
      return job;
    });
  }

  async renew(job: Job, leaseMs = 30_000): Promise<boolean> {
    if (!job.lockedBy) return false;
    const result = await this.database.db
      .update(backgroundJobs)
      .set({ leaseExpiresAt: new Date(Date.now() + leaseMs) })
      .where(
        and(
          eq(backgroundJobs.id, job.id),
          eq(backgroundJobs.state, 'running'),
          eq(backgroundJobs.lockedBy, job.lockedBy),
        ),
      )
      .returning({ id: backgroundJobs.id });
    return result.length === 1;
  }

  // A matching token means no other worker has reclaimed the job, even if a heartbeat was late.
  async settle(job: Job, succeeded: boolean): Promise<boolean> {
    if (!job.lockedBy) return false;
    const retry = !succeeded && job.attempts < job.maxAttempts;
    const result = await this.database.db
      .update(backgroundJobs)
      .set({
        state: succeeded ? 'succeeded' : retry ? 'pending' : 'failed',
        lockedBy: null,
        leaseExpiresAt: null,
        lastErrorCode: succeeded ? null : 'HANDLER_FAILED',
        runAfter: new Date(
          Date.now() + Math.min(300_000, 1000 * 2 ** Math.min(job.attempts, 8)),
        ),
      })
      .where(
        and(
          eq(backgroundJobs.id, job.id),
          eq(backgroundJobs.state, 'running'),
          eq(backgroundJobs.lockedBy, job.lockedBy),
        ),
      )
      .returning({ id: backgroundJobs.id });
    return result.length === 1;
  }

  async runOne(
    worker: string,
    handlers: Record<
      string,
      (payload: PolicyDocument, effectKey: string) => Promise<void>
    >,
    leaseMs = 30_000,
  ): Promise<boolean> {
    const job = await this.claim(worker, leaseMs);
    if (!job) return false;
    const heartbeat = setInterval(
      () => void this.renew(job, leaseMs).catch(() => false),
      Math.max(50, Math.floor(leaseMs / 3)),
    );
    let succeeded = false;
    try {
      const handler = handlers[job.type];
      if (!handler) throw new Error('Unknown job handler');
      await handler(job.payload, job.dedupeKey);
      succeeded = true;
    } catch {
      succeeded = false;
    } finally {
      clearInterval(heartbeat);
    }
    await this.settle(job, succeeded);
    return true;
  }
}
