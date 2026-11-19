import 'dotenv/config';
import type { PoolConfig } from 'pg';

export function databaseConfig(
  env: NodeJS.ProcessEnv = process.env,
): PoolConfig {
  let address: URL;
  try {
    address = new URL(env.DATABASE_URL ?? '');
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }
  if (!['postgres:', 'postgresql:'].includes(address.protocol)) {
    throw new Error(
      'DATABASE_URL must use the postgres or postgresql protocol',
    );
  }
  if (!address.hostname || !address.pathname || address.pathname === '/') {
    throw new Error('DATABASE_URL must include a host and database name');
  }
  if (
    env.NODE_ENV === 'production' &&
    address.searchParams.get('sslmode') !== 'verify-full'
  ) {
    throw new Error('Production DATABASE_URL requires sslmode=verify-full');
  }
  const max = Number(env.DATABASE_POOL_MAX ?? '10');
  if (!Number.isInteger(max) || max < 1 || max > 100) {
    throw new Error('DATABASE_POOL_MAX must be an integer from 1 to 100');
  }
  return {
    connectionString: address.toString(),
    max,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    application_name: 'immortalz-api',
  };
}
