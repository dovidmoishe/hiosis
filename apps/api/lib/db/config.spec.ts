import { databaseConfig } from './config';

describe('databaseConfig', () => {
  it('requires verified database TLS in production', () => {
    expect(() =>
      databaseConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://localhost/test',
      }),
    ).toThrow('sslmode=verify-full');
    expect(
      databaseConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://localhost/test?sslmode=verify-full',
      }).connectionString,
    ).toContain('sslmode=verify-full');
  });
  it('rejects missing/non-PostgreSQL addresses without leaking credentials', () => {
    expect(() => databaseConfig({})).toThrow('valid PostgreSQL connection URL');
    expect(() =>
      databaseConfig({
        DATABASE_URL: 'https://user:private-value@example.com',
      }),
    ).toThrow('postgres or postgresql protocol');
  });

  it('rejects invalid pool bounds', () => {
    for (const max of ['0', '-1', '101', '1.5', 'invalid']) {
      expect(() =>
        databaseConfig({
          DATABASE_URL: 'postgresql://localhost/test',
          DATABASE_POOL_MAX: max,
        }),
      ).toThrow('integer from 1 to 100');
    }
  });

  it('provides bounded connections and timeouts', () => {
    expect(
      databaseConfig({ DATABASE_URL: 'postgresql://localhost/test' }),
    ).toMatchObject({
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
  });
});
