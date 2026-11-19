import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { databaseConfig } from './config';
import {
  games,
  users,
  teams,
  teamMembers,
  registryAllocations,
} from './schema';

async function main(): Promise<void> {
  const config = databaseConfig();
  const hostname = new URL(config.connectionString!).hostname;
  if (
    process.env.NODE_ENV === 'production' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  ) {
    throw new Error(
      'Development seeding is restricted to local non-production databases',
    );
  }
  const pool = new Pool(config);
  try {
    const db = drizzle(pool);
    await db.transaction(async (tx) => {
      await tx
        .insert(games)
        .values({
          id: '00000000-0000-4000-8000-000000000001',
          slug: 'development-title',
          name: 'Development title (metadata only)',
          rosterMin: 3,
          rosterMax: 4,
          lineupSize: 3,
          requiredActiveMembers: 3,
          maxConcurrentTeamsPerPlayer: 1,
          activeTeamCapacity: 64,
          policy: {
            developmentOnly: true,
            formats: ['single_elimination', 'placement_heats'],
          },
        })
        .onConflictDoNothing();
      const gameId = '00000000-0000-4000-8000-000000000001';
      const userIds = [2, 3, 4].map(
        (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      );
      await tx
        .insert(users)
        .values(
          userIds.map((id, index) => ({
            id,
            displayName: `Development player ${index + 1}`,
          })),
        )
        .onConflictDoNothing();
      const teamId = '00000000-0000-4000-8000-000000000005';
      await tx
        .insert(teams)
        .values({
          id: teamId,
          gameId,
          ownerId: userIds[0],
          name: 'Development collective',
          normalisedName: 'development collective',
        })
        .onConflictDoNothing();
      await tx
        .insert(teamMembers)
        .values(
          userIds.map((userId, index) => ({
            id: `00000000-0000-4000-8000-${String(index + 6).padStart(12, '0')}`,
            userId,
            teamId,
            gameId,
          })),
        )
        .onConflictDoNothing();
      await tx
        .insert(registryAllocations)
        .values({ id: '00000000-0000-4000-8000-000000000009', teamId, gameId })
        .onConflictDoNothing();
    });
    console.log(
      'Local fixtures seeded: title, three unverified players, one team; no login credentials, roles, wallets, results, or achievements created',
    );
  } finally {
    await pool.end();
  }
}

void main().catch(() => {
  console.error('Development seed failed; check local database configuration');
  process.exitCode = 1;
});
