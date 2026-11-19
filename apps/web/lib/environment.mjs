export function apiBase(env) {
  const base = env.API_BASE_URL ?? (env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:3001/api/v1');
  if (!base) throw new Error('API_BASE_URL is required in production');
  const url = new URL(base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Invalid API_BASE_URL');
  return base.replace(/\/$/, '');
}
export function apiPath(path) {
  if (!/^\/[a-zA-Z0-9/_-]*$/.test(path) || path.includes('..')) throw new Error('Invalid API path');
  return path;
}
