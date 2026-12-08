import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { apiBase } from './environment.mjs';
import type { StaffAccess } from './admin-types';

type Result<T> = { ok: true; data: T } | { ok: false; status: number };
export async function adminRead<T>(path: 'access' | 'overview' | 'staff' | 'activity' | 'chat-reports', offset = 0): Promise<Result<T>> {
  const session = (await cookies()).get('immortalz_session')?.value;
  if (!session) return { ok: false, status: 401 };
  try {
    const response = await fetch(`${apiBase(process.env)}/admin/${path}${['staff', 'activity', 'chat-reports'].includes(path) ? `?limit=20&offset=${offset}` : ''}`, { headers: { Authorization: `Bearer ${session}` }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, data: await response.json() as T };
  } catch { return { ok: false, status: 503 }; }
}
// Request-local deduplication only; never share staff state between users.
export const staffAccess = cache(() => adminRead<StaffAccess>('access'));
export function pageOffset(value: string | string[] | undefined): number { return typeof value === 'string' && /^\d+$/.test(value) && Number(value) <= 1_000_000 ? Number(value) : 0; }
