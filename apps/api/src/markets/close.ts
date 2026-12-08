import { sql } from 'drizzle-orm';
import type { DatabaseService } from '../../lib/db/database.service';

export const CLOSE_CHANNEL = 'fixture_market_close';
// Inside a transaction the notification is delivered on commit only.
export async function closeFixtureMarkets(
  db: Pick<DatabaseService['db'], 'execute'>,
  matchIds: string[],
) {
  for (const id of matchIds)
    await db.execute(sql`select pg_notify(${CLOSE_CHANNEL}, ${id})`);
}
