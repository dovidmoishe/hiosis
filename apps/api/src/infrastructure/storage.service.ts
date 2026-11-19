import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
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
import { eq } from 'drizzle-orm';
import { appConfig } from '../../lib/config';
import { DatabaseService } from '../../lib/db/database.service';
import { mediaObjects } from '../../lib/db/schema';
import { requireCapability } from '../common/principal';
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
  constructor(private readonly database: DatabaseService) {}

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
    // Cross-owner/tournament evidence grants are supplied by later scoped feature policies.
    if (record.uploadedBy !== actor.userId)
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
}
