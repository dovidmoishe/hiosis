import 'server-only';
import { apiBase, apiPath } from './environment.mjs';

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly requestId?: string) { super('The service could not complete this request'); }
}
export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase(process.env)}${apiPath(path)}`, { ...options, cache: 'no-store', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new ApiError(response.status, response.headers.get('x-request-id') ?? undefined);
  return response.json() as Promise<T>;
}
export async function platformAvailable(): Promise<boolean> {
  try { const result = await api<{ status: string }>('/health/ready'); return result.status === 'ready'; }
  catch { return false; }
}
