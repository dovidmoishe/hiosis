import { NextRequest, NextResponse } from 'next/server';
import { apiBase } from '@/lib/environment.mjs';

const reads = new Set(['access', 'overview', 'staff', 'activity']);
const writes = new Set(['verify/options', 'verify', 'staff/search', 'staff/grant', 'staff/revoke']);
const fail = (status: number, message: string) => NextResponse.json({ error: { message } }, { status, headers: { 'Cache-Control': 'no-store' } });
async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join('/');
  const mutation = request.method === 'POST';
  if (!(mutation ? writes : reads).has(path) || request.nextUrl.search) return fail(404, 'Not found');
  const session = request.cookies.get('immortalz_session')?.value;
  if (!session) return fail(401, 'Sign in to continue');
  let body: string | undefined;
  if (mutation) {
    const origin = process.env.WEB_ORIGIN ?? (process.env.NODE_ENV === 'production' ? null : request.nextUrl.origin);
    if (!origin) return fail(503, 'Staff services are not configured');
    if (request.headers.get('origin') !== origin || !request.headers.get('content-type')?.startsWith('application/json')) return fail(403, 'Request rejected');
    const reader = request.body?.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    if (reader) while (true) {
      const chunk = await reader.read(); if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 24_000) { await reader.cancel(); return fail(413, 'Request is too large'); }
      chunks.push(chunk.value);
    }
    body = Buffer.concat(chunks).toString('utf8');
  }
  try {
    const upstream = await fetch(`${apiBase(process.env)}/admin/${path}`, { method: request.method, body, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25_000) });
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return fail(503, 'Staff services are temporarily unavailable. Try again.'); }
}
export const GET = forward;
export const POST = forward;
