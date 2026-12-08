import { isUUID } from 'class-validator';

type GameSource = { secret: string; publisherId: string };

function validSource(value: unknown): value is GameSource {
  return (
    typeof value === 'object' &&
    value !== null &&
    'secret' in value &&
    typeof value.secret === 'string' &&
    value.secret.length >= 32 &&
    'publisherId' in value &&
    typeof value.publisherId === 'string' &&
    isUUID(value.publisherId)
  );
}

// Deployment configuration maps each fixture to its own publisher credential.
export function gameSource(matchId: string): GameSource | undefined {
  const configured = process.env.GAME_RESULT_SOURCES;
  if (!configured) return;
  const sources: unknown = JSON.parse(configured);
  if (typeof sources !== 'object' || sources === null || Array.isArray(sources))
    throw new Error('Invalid GAME_RESULT_SOURCES fixture map');
  const source: unknown = Object.getOwnPropertyDescriptor(
    sources,
    matchId,
  )?.value;
  if (source === undefined) return;
  if (!validSource(source))
    throw new Error('Invalid fixture publisher configuration');
  return source;
}
