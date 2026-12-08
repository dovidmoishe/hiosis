import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  GetPublicAccessBlockCommand,
  GetBucketPolicyStatusCommand,
} from '@aws-sdk/client-s3';
import { mkdir, writeFile, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { STAFF_LOCK } from '../admin/staff.service';
import { appConfig } from '../../lib/config';
import { DatabaseService } from '../../lib/db/database.service';
import { mediaObjects } from '../../lib/db/schema';
import { requireCapability } from '../common/principal';
import { AccessService } from '../access/access.service';
import type { Principal } from '../common/principal';

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly config = appConfig();
  private readonly s3 =
    this.config.storageDriver === 's3'
      ? new S3Client({
          region: this.config.storageRegion,
          endpoint: this.config.storageEndpoint,
          forcePathStyle: Boolean(this.config.storageEndpoint),
        })
      : undefined;
  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly access?: AccessService,
  ) {}

  // Evidence attached to a result is readable by staff assigned to that match or its organisers.
  private async staffMayRead(actor: Principal, id: string) {
    if (!this.access) return false;
    try {
      await this.access.session(actor, true);
    } catch {
      return false;
    }
    const rows = (
      await this.database.db.execute<{
        tournamentId: string;
        assigned: boolean;
      }>(
        sql`select distinct rr.tournament_id as "tournamentId",exists(select 1 from match_staff ms where ms.match_id=rr.match_id and ms.user_id=${actor.userId} and ms.revoked_at is null and ms.capability in ('host','audit','verify','resolve_dispute')) as assigned from audit_materials am join result_revisions rr on rr.id=am.result_revision_id where am.media_object_id=${id}`,
      )
    ).rows;
    if (rows.some((r) => r.assigned)) return true;
    for (const r of rows)
      try {
        await this.access.resource(actor, 'tournament:manage', {
          type: 'tournament',
          id: r.tournamentId,
        });
        return true;
      } catch {
        continue;
      }
    return false;
  }

  async onModuleInit(): Promise<void> {
    if (!this.s3) return;
    const block = await this.s3.send(
      new GetPublicAccessBlockCommand({ Bucket: this.config.storageBucket }),
    );
    const policy = await this.s3.send(
      new GetBucketPolicyStatusCommand({ Bucket: this.config.storageBucket }),
    );
    const access = block.PublicAccessBlockConfiguration;
    if (
      !access?.BlockPublicAcls ||
      !access.IgnorePublicAcls ||
      !access.BlockPublicPolicy ||
      !access.RestrictPublicBuckets ||
      policy.PolicyStatus?.IsPublic !== false
    )
      throw new Error('Storage bucket must block all public access');
  }

  async put(actor: Principal, bytes: Buffer, contentType: string) {
    requireCapability(actor, 'media:write');
    if (
      !Buffer.isBuffer(bytes) ||
      bytes.length === 0 ||
      bytes.length > 5 * 1024 * 1024
    )
      throw new BadRequestException(
        'File size must be between 1 byte and 5 MiB',
      );
    const valid =
      contentType === 'image/png'
        ? bytes
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : contentType === 'image/jpeg'
          ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          : contentType === 'application/pdf'
            ? bytes.subarray(0, 5).toString() === '%PDF-'
            : false;
    if (!valid) throw new BadRequestException('Unsupported file content');
    const key = randomUUID();
    if (this.s3)
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.config.storageBucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
          ServerSideEncryption: 'AES256',
        }),
      );
    else {
      await mkdir(this.config.storageDirectory, {
        recursive: true,
        mode: 0o700,
      });
      await writeFile(join(this.config.storageDirectory, key), bytes, {
        mode: 0o600,
        flag: 'wx',
      });
    }
    try {
      const [record] = await this.database.db
        .insert(mediaObjects)
        .values({
          storageKey: key,
          uploadedBy: actor.userId,
          contentType,
          checksum: createHash('sha256').update(bytes).digest('hex'),
          retentionClass: 'staff_audit',
        })
        .returning();
      return {
        id: record.id,
        contentType: record.contentType,
        createdAt: record.createdAt,
      };
    } catch (error) {
      // Compensate a failed metadata write. If deletion fails, surface failure for reconciliation.
      if (this.s3)
        await this.s3.send(
          new DeleteObjectCommand({
            Bucket: this.config.storageBucket,
            Key: key,
          }),
        );
      else await unlink(join(this.config.storageDirectory, key));
      throw error;
    }
  }

  async get(actor: Principal, id: string) {
    const [record] = await this.database.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, id));
    if (
      !record ||
      record.deletedAt ||
      (record.expiresAt && record.expiresAt <= new Date())
    )
      throw new NotFoundException();
    if (
      record.uploadedBy !== actor.userId &&
      !(await this.staffMayRead(actor, record.id))
    )
      throw new ForbiddenException('Access denied');
    if (!/^[0-9a-f-]{36}$/.test(record.storageKey))
      throw new NotFoundException();
    let bytes: Buffer;
    if (this.s3) {
      const result = await this.s3.send(
        new GetObjectCommand({
          Bucket: this.config.storageBucket,
          Key: record.storageKey,
        }),
      );
      if (
        !result.Body ||
        !result.ContentLength ||
        result.ContentLength > 5 * 1024 * 1024
      )
        throw new NotFoundException();
      bytes = Buffer.from(await result.Body.transformToByteArray());
    } else {
      try {
        bytes = await readFile(
          join(this.config.storageDirectory, record.storageKey),
        );
      } catch {
        throw new NotFoundException();
      }
    }
    return { bytes, contentType: record.contentType };
  }
  async purgeExpiredAudit(budgetMs = 60_000): Promise<number> {
    const deadline = Date.now() + budgetMs;
    let total = 0;
    for (;;) {
      const purged = await this.purgeBatch();
      total += purged;
      if (purged < 25 || Date.now() >= deadline) return total;
    }
  }
  private async purgeBatch(): Promise<number> {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(STAFF_LOCK);
      const candidates = (
        await tx.execute<{ id: string; storageKey: string }>(
          sql`select mo.id,mo.storage_key as "storageKey" from media_objects mo where mo.retention_class='staff_audit' and mo.deleted_at is null and not exists(select 1 from audit_materials am join result_revisions rr on rr.id=am.result_revision_id join tournaments t on t.id=rr.tournament_id where am.media_object_id=mo.id and (t.closed_at is null or t.closed_at>clock_timestamp()-interval '30 days' or exists(select 1 from disputes d where d.tournament_id=t.id and d.state in ('open','under_review','escalated')))) and ((exists(select 1 from audit_materials am where am.media_object_id=mo.id)) or mo.created_at<clock_timestamp()-interval '30 days') order by mo.id for update of mo skip locked limit 25`,
        )
      ).rows;
      for (const item of candidates) {
        if (!/^[0-9a-f-]{36}$/.test(item.storageKey))
          throw new Error('Invalid retained media key');
        if (this.s3)
          await this.s3.send(
            new DeleteObjectCommand({
              Bucket: this.config.storageBucket,
              Key: item.storageKey,
            }),
            { abortSignal: AbortSignal.timeout(5000) },
          );
        else
          try {
            await unlink(join(this.config.storageDirectory, item.storageKey));
          } catch (e: unknown) {
            if (!(
              e &&
              typeof e === 'object' &&
              'code' in e &&
              e.code === 'ENOENT'
            ))
              throw e;
          }
        await tx
          .update(mediaObjects)
          .set({ deletedAt: new Date() })
          .where(eq(mediaObjects.id, item.id));
        await tx.execute(
          sql`insert into audit_events(actor_kind,action,resource_type,resource_id,request_id,reason) values('system','media.retention_expired','media',${item.id},${randomUUID()},'Thirty-day private audit retention elapsed without a competition dispute hold')`,
        );
      }
      return candidates.length;
    });
  }
}
