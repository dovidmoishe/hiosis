import { NextRequest, NextResponse } from 'next/server';
import { apiBase } from '@/lib/environment.mjs';

const writes = new Set(['titles/save', 'titles/archive', 'profiles/select', 'profiles/handle', 'review/queue', 'review/decision']);
const reads = new Set(['titles', 'manage', 'profiles/mine', 'review/scopes']);
const fail = (status: number, message: string) => NextResponse.json({ error: { message } }, { status, headers: { 'Cache-Control': 'no-store' } });
async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join('/');
  const mutation = request.method === 'POST';
  if (mutation ? !writes.has(path) : !reads.has(path) && !/^profiles\/[0-9a-f-]{36}$/i.test(path)) return fail(404, 'Not found');
  for (const [key, value] of request.nextUrl.searchParams) if (mutation || !['offset', 'limit'].includes(key) || !/^\d+$/.test(value) || Number(value) > 1000000) return fail(400, 'Invalid page');
  const session = request.cookies.get('immortalz_session')?.value;
  if (path !== 'titles' && !session) return fail(401, 'Sign in to continue');
  let body: string | undefined;
  if (mutation) {
    const origin = process.env.WEB_ORIGIN ?? (process.env.NODE_ENV === 'production' ? null : request.nextUrl.origin);
    if (!origin) return fail(503, 'Services are not configured');
    if (request.headers.get('origin') !== origin || !request.headers.get('content-type')?.startsWith('application/json')) return fail(403, 'Request rejected');
    const reader = request.body?.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    if (reader) while (true) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.byteLength; if (size > 24000) { await reader.cancel(); return fail(413, 'Request is too large'); } chunks.push(chunk.value); }
    body = Buffer.concat(chunks).toString('utf8');
  }
  try {
    const upstream = await fetch(`${apiBase(process.env)}/catalogue/${path}${request.nextUrl.search}`, { method: request.method, body, headers: { 'Content-Type': 'application/json', ...(path !== 'titles' ? { Authorization: `Bearer ${session}` } : {}) }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25000) });
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return fail(503, 'Services are temporarily unavailable. Try again.'); }
}
export const GET = forward;
export const POST = forward;
