import { createHmac, randomUUID } from 'node:crypto';
import { parseGameSources, signingKey, verifySignature } from './game-source';

const secret = 'fixture-secret-fixture-secret-0001';
const key = signingKey(secret);
const body = Buffer.from('{"eventId":"e","outcome":"first"}');
const now = 1_800_000_000_000;
const ts = String(now / 1000);
const sign = (t: string, b: Buffer = body) =>
  createHmac('sha256', Buffer.from(key, 'hex'))
    .update(`${t}.`)
    .update(b)
    .digest('hex');

describe('game event signatures', () => {
  it('accepts a fresh signature over the raw body', () => {
    expect(verifySignature(key, ts, sign(ts), body, now)).toBe(true);
    expect(verifySignature(key, ts, `sha256=${sign(ts)}`, body, now)).toBe(
      true,
    );
  });
  it('rejects a wrong key, altered body or malformed signature', () => {
    const other = signingKey('another-secret-another-secret-0002');
    expect(verifySignature(other, ts, sign(ts), body, now)).toBe(false);
    expect(
      verifySignature(
        key,
        ts,
        sign(ts),
        Buffer.concat([body, Buffer.from(' ')]),
        now,
      ),
    ).toBe(false);
    expect(verifySignature(key, ts, 'zz', body, now)).toBe(false);
    expect(verifySignature(key, ts, undefined, body, now)).toBe(false);
    expect(verifySignature(key, ts, sign(ts), undefined, now)).toBe(false);
  });
  it('rejects timestamps outside five minutes', () => {
    const stale = String(now / 1000 - 301);
    const future = String(now / 1000 + 301);
    expect(verifySignature(key, stale, sign(stale), body, now)).toBe(false);
    expect(verifySignature(key, future, sign(future), body, now)).toBe(false);
    expect(verifySignature(key, 'soon', sign('soon'), body, now)).toBe(false);
  });
});

describe('GAME_RESULT_SOURCES bootstrap', () => {
  it('parses an empty or valid map', () => {
    const matchId = randomUUID(),
      publisherId = randomUUID();
    expect(parseGameSources(undefined)).toEqual([]);
    expect(parseGameSources('{}')).toEqual([]);
    expect(
      parseGameSources(JSON.stringify({ [matchId]: { publisherId, secret } })),
    ).toEqual([{ matchId, publisherId, secret }]);
  });
  it('fails fast on malformed configuration', () => {
    expect(() => parseGameSources('{')).toThrow(/must be JSON/);
    expect(() => parseGameSources('[]')).toThrow(/must map/);
    expect(() =>
      parseGameSources(
        JSON.stringify({ 'not-a-uuid': { publisherId: randomUUID(), secret } }),
      ),
    ).toThrow(/Invalid/);
    expect(() =>
      parseGameSources(
        JSON.stringify({
          [randomUUID()]: { publisherId: randomUUID(), secret: 'short' },
        }),
      ),
    ).toThrow(/Invalid/);
  });
});
