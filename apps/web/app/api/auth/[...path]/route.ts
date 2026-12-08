import { NextRequest, NextResponse } from 'next/server';
import { apiBase } from '@/lib/environment.mjs';

const COOKIE = 'immortalz_session';
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' } as const;
const rememberedCookieSeconds = 365 * 24 * 60 * 60;
const reads = new Set(['config', 'me']);
const writes = new Set(['otp/start', 'otp/verify', 'otp/finish', 'challenge', 'session', 'passkey/resolve', 'profile', 'wallet/refresh', 'logout', 'logout-all']);
const privatePaths = new Set(['me', 'profile', 'wallet/refresh', 'logout', 'logout-all']);
// Rate limits are per visitor, so pass on the client address that the trusted edge
// recorded (WEB_CLIENT_IP_HEADER, e.g. x-forwarded-for). Set the API's TRUST_PROXY to 1.
function clientAddress(request: NextRequest): Record<string, string> {
  const header = process.env.WEB_CLIENT_IP_HEADER?.trim().toLowerCase();
  const value = header && request.headers.get(header)?.split(',').at(-1)?.trim();
  return value && /^[0-9a-f:.]{2,45}$/i.test(value) ? { 'X-Forwarded-For': value } : {};
}
const responseError = (message: string, status: number) => NextResponse.json({ error: { message } }, { status, headers: { 'cache-control': 'no-store' } });

async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join('/');
  const mutation = request.method === 'POST';
  if (!(mutation ? writes : reads).has(path)) return responseError('Not found', 404);
  // Browser cookies stay on this origin. Never proxy arbitrary URLs, methods or headers.
  const expectedOrigin = process.env.WEB_ORIGIN ?? (process.env.NODE_ENV === 'production' ? null : `${request.nextUrl.protocol}//${request.headers.get('host')}`);
  if (mutation && !expectedOrigin) return responseError('Account services are not configured', 503);
  if (mutation && (request.headers.get('origin') !== expectedOrigin || !request.headers.get('content-type')?.startsWith('application/json'))) return responseError('Request rejected', 403);
  let body: string | undefined;
  if (mutation) {
    if (Number(request.headers.get('content-length') ?? 0) > 48_000) return responseError('Request is too large', 413);
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 48_000) { await reader.cancel(); return responseError('Request is too large', 413); }
        chunks.push(chunk.value);
      }
    }
    body = Buffer.concat(chunks).toString('utf8');
  }
  const session = request.cookies.get(COOKIE)?.value;
  if (privatePaths.has(path) && !session) return responseError('Sign in to continue', 401);
  try {
    const upstream = await fetch(`${apiBase(process.env)}/auth/${path}`, {
      method: request.method, body, cache: 'no-store', signal: AbortSignal.timeout(25_000), redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...clientAddress(request), ...(privatePaths.has(path) && session ? { Authorization: `Bearer ${session}` } : {}) },
    });
    const data = await upstream.json();
    const response = NextResponse.json(
      upstream.ok && !data.reviewRequired && (path === 'otp/finish' || path === 'session')
        ? { providerSession: data.providerSession, expiresAt: data.expiresAt }
        : data,
      { status: upstream.status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } },
    );
    if (upstream.ok && !data.reviewRequired && (path === 'otp/finish' || path === 'session')) {
      if (typeof data.token !== 'string' || !/^[\w-]{43}$/.test(data.token)) return responseError('Unable to establish a session', 502);
      response.cookies.set(COOKIE, data.token, { ...cookieOptions, ...(data.expiresAt === null ? { maxAge: rememberedCookieSeconds } : { expires: new Date(data.expiresAt) }) });
    } else if (upstream.ok && path === 'me' && session && data.session?.expiresAt === null) {
      response.cookies.set(COOKIE, session, { ...cookieOptions, maxAge: rememberedCookieSeconds });
    }
    if (path === 'logout' || path === 'logout-all' || (upstream.status === 401 && privatePaths.has(path))) response.cookies.set(COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 0 });
    return response;
  } catch { return responseError('Account services are temporarily unavailable. Please try again.', 503); }
}

export const GET = forward;
export const POST = forward;
