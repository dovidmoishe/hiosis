import { BadRequestException } from '@nestjs/common';
import { appConfig } from '../../lib/config';
import { PaginationPipe } from './http';

describe('configuration and API pagination', () => {
  it('rejects dangerous production defaults and origins', () => {
    expect(() => appConfig({ NODE_ENV: 'production' })).toThrow();
    expect(() =>
      appConfig({ WEB_ORIGIN: 'http://user:secret@localhost:3000' }),
    ).toThrow();
    expect(() =>
      appConfig({ WEB_ORIGIN: 'http://localhost:3000/path' }),
    ).toThrow();
    expect(() => appConfig({ PORT: 'invalid' })).toThrow();
    expect(() =>
      appConfig({
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://example.com',
        STORAGE_DRIVER: 'local',
      }),
    ).toThrow();
    expect(() =>
      appConfig({
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://example.com',
        STORAGE_DRIVER: 's3',
      }),
    ).toThrow();
  });
  it('accepts explicit secure production configuration', () => {
    expect(
      appConfig({
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://example.com',
        STORAGE_DRIVER: 's3',
        STORAGE_BUCKET: 'private',
        STORAGE_REGION: 'us-east-1',
      }).storageDriver,
    ).toBe('s3');
  });
  it('bounds and validates pagination without silently truncating values', () => {
    const pipe = new PaginationPipe();
    expect(pipe.transform({})).toEqual({ limit: 20, offset: 0 });
    expect(pipe.transform({ limit: '100', offset: '20' })).toEqual({
      limit: 100,
      offset: 20,
    });
    for (const input of [
      { limit: '101' },
      { limit: '0' },
      { limit: '1.5' },
      { offset: '-1' },
      { limit: ['2'] },
      { extra: 'ignored' },
    ])
      expect(() => pipe.transform(input)).toThrow(BadRequestException);
  });
});
