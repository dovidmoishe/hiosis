import { S3Client } from '@aws-sdk/client-s3';
import { StorageService } from './storage.service';
import { DatabaseService } from '../../lib/db/database.service';

describe('production storage privacy', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    process.env.WEB_ORIGIN = 'https://example.com';
    process.env.STORAGE_DRIVER = 's3';
    process.env.STORAGE_BUCKET = 'private-test';
    process.env.STORAGE_REGION = 'us-east-1';
  });
  afterEach(() => {
    process.env = { ...saved };
    jest.restoreAllMocks();
  });
  it('refuses a bucket that permits public access', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send');
    send.mockResolvedValueOnce({
      PublicAccessBlockConfiguration: { BlockPublicAcls: false },
    } as never);
    send.mockResolvedValueOnce({ PolicyStatus: { IsPublic: true } } as never);
    await expect(
      new StorageService({} as DatabaseService).onModuleInit(),
    ).rejects.toThrow('block all public access');
  });
  it('accepts a fully blocked non-public bucket without changing its policy', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send');
    send.mockResolvedValueOnce({
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    } as never);
    send.mockResolvedValueOnce({ PolicyStatus: { IsPublic: false } } as never);
    await expect(
      new StorageService({} as DatabaseService).onModuleInit(),
    ).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
  });
});
