import { and, eq, inArray } from 'drizzle-orm';
import { isUUID } from 'class-validator';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import * as s from '../../lib/db/schema';
import type { DatabaseService } from '../../lib/db/database.service';
import type { EligibilityTx as Tx } from '../eligibility/eligibility.service';

export type GameSource = typeof s.gameResultSources.$inferSelect;
type Seed = { matchId: string; publisherId: string; secret: string };

// Hosts sign with SHA-256(secret); the database keeps only that derived key.
export const signingKey = (secret: string) =>
  createHash('sha256').update(secret).digest('hex');
export const SIGNATURE_WINDOW_MS = 5 * 60_000;

export function verifySignature(
  key: string,
  timestamp: string | undefined,
  signature: string | undefined,
  body: Buffer | undefined,
  now = Date.now(),
) {
  if (!timestamp || !signature || !body || !/^\d{1,13}$/.test(timestamp))
    return false;
  if (Math.abs(now - Number(timestamp) * 1000) > SIGNATURE_WINDOW_MS)
    return false;
  const expected = createHmac('sha256', Buffer.from(key, 'hex'))
    .update(`${timestamp}.`)
    .update(body)
    .digest();
  const given = Buffer.from(signature.replace(/^sha256=/, ''), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function gameSource(
  tx: Tx | DatabaseService['db'],
  matchId: string,
) {
  const [source] = await tx
    .select()
    .from(s.gameResultSources)
    .where(
      and(
        eq(s.gameResultSources.matchId, matchId),
        eq(s.gameResultSources.connected, true),
      ),
    );
  return source;
}

// Parsed once at boot. A malformed map stops startup instead of failing requests.
export function parseGameSources(configured: string | undefined): Seed[] {
  if (!configured?.trim()) return [];
  let sources: unknown;
  try {
    sources = JSON.parse(configured);
  } catch {
    throw new Error('GAME_RESULT_SOURCES must be JSON');
  }
  if (typeof sources !== 'object' || sources === null || Array.isArray(sources))
    throw new Error('GAME_RESULT_SOURCES must map fixture IDs to publishers');
  return Object.entries(sources).map(([matchId, value]: [string, unknown]) => {
    if (
      !isUUID(matchId) ||
      typeof value !== 'object' ||
      value === null ||
      !('secret' in value) ||
      typeof value.secret !== 'string' ||
      value.secret.length < 32 ||
      !('publisherId' in value) ||
      typeof value.publisherId !== 'string' ||
      !isUUID(value.publisherId)
    )
      throw new Error(`Invalid GAME_RESULT_SOURCES entry for ${matchId}`);
    return { matchId, publisherId: value.publisherId, secret: value.secret };
  });
}

export async function seedGameSources(
  database: DatabaseService,
  seeds: Seed[],
) {
  if (!seeds.length) return;
  await database.db.transaction(async (tx) => {
    const users = await tx
      .select({ id: s.users.id })
      .from(s.users)
      .where(
        inArray(
          s.users.id,
          seeds.map((x) => x.publisherId),
        ),
      );
    const fixtures = await tx
      .select({ id: s.matches.id, tournamentId: s.matches.tournamentId })
      .from(s.matches)
      .where(
        inArray(
          s.matches.id,
          seeds.map((x) => x.matchId),
        ),
      );
    for (const seed of seeds) {
      if (!users.some((u) => u.id === seed.publisherId))
        throw new Error(
          `GAME_RESULT_SOURCES publisher for ${seed.matchId} is not a user`,
        );
      const fixture = fixtures.find((m) => m.id === seed.matchId);
      if (!fixture)
        throw new Error(
          `GAME_RESULT_SOURCES fixture ${seed.matchId} does not exist`,
        );
      const values = {
        publisherId: seed.publisherId,
        signingKey: signingKey(seed.secret),
        connected: true,
      };
      await tx
        .insert(s.gameResultSources)
        .values({
          ...values,
          matchId: fixture.id,
          tournamentId: fixture.tournamentId,
        })
        .onConflictDoUpdate({
          target: s.gameResultSources.matchId,
          set: values,
        });
    }
  });
}

export async function copyGameSource(tx: Tx, from: string, to: string) {
  const source = await gameSource(tx, from);
  if (source)
    await tx
      .insert(s.gameResultSources)
      .values({ ...source, matchId: to, createdAt: new Date() });
}
