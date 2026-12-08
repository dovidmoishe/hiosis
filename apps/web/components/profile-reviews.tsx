'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { catalogueRequest as api, message } from '@/lib/catalogue-client';
import { VerifyStaff } from './admin-controls';
import { Icon } from './icons';
import { MAX_TIMER_MS } from '@/lib/timers';
type Item = {
  id: string;
  handle: string;
  version: number;
  playerName: string;
  titleName: string;
};
export function ProfileReviews() {
  const [until, setUntil] = useState('');
  const [scopes, setScopes] = useState<{ id: string; name: string }[]>([]);
  const [verified, setVerified] = useState(false);
  const [scope, setScope] = useState('');
  const [ready, setReady] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function loadScopes() {
    const data = await api<{
      verified: boolean;
      verifiedUntil: string | null;
      items: { id: string; name: string }[];
    }>('review/scopes');
    setScopes(data.items);
    setVerified(data.verified);
    setUntil(data.verifiedUntil ?? '');
    setReady(true);
  }
  useEffect(() => {
    let active = true;
    api<{
      verified: boolean;
      verifiedUntil: string | null;
      items: { id: string; name: string }[];
    }>('review/scopes')
      .then((data) => {
        if (active) {
          setScopes(data.items);
          setVerified(data.verified);
          setUntil(data.verifiedUntil ?? '');
          setReady(true);
        }
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const clear = () => {
      setVerified(false);
      setScopes([]);
      setScope('');
      setItems([]);
    };
    const check = () => {
      clearTimeout(timer);
      if (!until) return;
      const remaining = Date.parse(until) - Date.now();
      if (remaining <= 0) clear();
      else timer = setTimeout(check, Math.min(remaining, MAX_TIMER_MS));
    };
    check();
    window.addEventListener('focus', check);
    window.addEventListener('hiosis:session-expired', clear);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('hiosis:session-expired', clear);
    };
  }, [until]);
  async function queue(id: string, page = 0) {
    setBusy(true);
    setError('');
    try {
      const data = await api<{ items: Item[]; hasMore: boolean }>(
        'review/queue',
        { offset: page, ...(id !== 'platform' ? { organisationId: id } : {}) },
      );
      setItems(data.items);
      setOffset(page);
      setHasMore(data.hasMore);
      setScope(id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="catalogue-workspace handle-review" aria-busy={busy}>
      {error && (
        <div className="auth-error" role="alert">
          {error}{' '}
          <button
            className="text-button"
            onClick={() => void loadScopes().catch((e) => setError(message(e)))}
          >
            Try again
          </button>
          {!ready && <Link href="/sign-in">Sign in</Link>}
        </div>
      )}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      {ready && !verified && (
        <section className="admin-panel">
          <h2>Verify staff access.</h2>
          <VerifyStaff
            onVerified={() =>
              void loadScopes().catch((e) => setError(message(e)))
            }
          />
        </section>
      )}
      {ready && verified && !scopes.length && (
        <p>No profile-review permissions assigned.</p>
      )}
      {scopes.length > 0 && (
        <label className="auth-fields">
          Review scope
          <select
            aria-label="Review scope"
            disabled={busy}
            value={scope}
            onChange={(e) => {
              if (e.target.value) void queue(e.target.value);
              else {
                setScope('');
                setItems([]);
              }
            }}
          >
            <option value="">Choose a workspace</option>
            {scopes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {scope && (
        <>
          <p className="muted">
            Confirm the submitted handle manually. This does not verify
            ownership of an external game account.
          </p>
          {!items.length && <p>No handles awaiting review.</p>}
          {items.map((item) => (
            <article key={`${item.id}-${item.version}`} className="admin-panel">
              <h2>{item.playerName}</h2>
              <p>
                {item.titleName} / <strong>{item.handle}</strong>
              </p>
              <form
                className="auth-fields"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const fields = Object.fromEntries(
                    new FormData(e.currentTarget),
                  );
                  setBusy(true);
                  setError('');
                  try {
                    await api('review/decision', {
                      ...fields,
                      profileId: item.id,
                      version: item.version,
                      ...(scope !== 'platform'
                        ? { organisationId: scope }
                        : {}),
                    });
                    await queue(scope, offset);
                    setNotice(`Review saved for ${item.handle}.`);
                  } catch (e) {
                    setError(message(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label>
                  Decision
                  <select
                    aria-label={`Decision for ${item.handle}`}
                    name="decision"
                  >
                    <option value="confirm">Confirm handle</option>
                    <option value="reject">Request correction</option>
                  </select>
                </label>
                <label>
                  Review reason
                  <input name="reason" required minLength={8} maxLength={500} />
                </label>
                <button className="button" disabled={busy}>
                  Save review
                </button>
              </form>
            </article>
          ))}
          <div className="catalogue-pagination">
            <button
              className="text-button"
              disabled={!offset || busy}
              onClick={() => void queue(scope, offset - 20)}
            >
              Previous
            </button>
            <button
              className="text-button"
              disabled={!hasMore || busy}
              onClick={() => void queue(scope, offset + 20)}
            >
              Next
            </button>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => void queue(scope)}
            >
              Refresh queue
              <Icon name="refresh" />
            </button>
          </div>
        </>
      )}
    </section>
  );
}
