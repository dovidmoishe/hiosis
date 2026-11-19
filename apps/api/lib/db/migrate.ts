import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { databaseConfig } from './config';
import { migrationsFolder } from './paths';

async function main(): Promise<void> {
  const pool = new Pool(databaseConfig());
  try {
    await migrate(drizzle(pool), { migrationsFolder });
    console.log('Database migrations applied');
  } finally {
    await pool.end();
  }
}

void main().catch(() => {
  console.error(
    'Migration failed. Check the database configuration and migration state.',
  );
  process.exitCode = 1;
});
