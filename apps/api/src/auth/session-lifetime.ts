import { sql, type SQLWrapper } from 'drizzle-orm';

export function persistentLocalSignIn(env = process.env) {
  return (
    env.NODE_ENV === 'development' && env.LOCAL_PERSISTENT_SIGN_IN === '1'
  );
}

// Only the local launcher accepts sessions issued without an expiry.
export function sessionIsCurrent(expiresAt: SQLWrapper) {
  return persistentLocalSignIn()
    ? sql`(${expiresAt} is null or ${expiresAt} > clock_timestamp())`
    : sql`${expiresAt} > clock_timestamp()`;
}
