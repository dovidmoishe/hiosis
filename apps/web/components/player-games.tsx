'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Icon } from './icons';
import {
  catalogueRequest as api,
  CatalogueError,
  message,
  formatName,
  type Title,
} from '@/lib/catalogue-client';

type Row = {
  id: string;
  name?: string;
  teamName?: string;
  action?: string;
  reason?: string;
  type?: string;
  category?: string;
  progression?: string;
  outcome?: string;
  issuer?: string;
  scope?: string;
  eligible?: boolean;
  checkpoint?: string;
  revision?: number;
  points?: string;
  score?: string;
  position?: number;
  placement?: number;
  handle?: string;
  joinedAt?: string;
  leftAt?: string | null;
  createdAt?: string;
  occurredAt?: string;
  verifiedAt?: string;
  evaluatedAt?: string;
  expiresAt?: string | null;
};
const sections = [
  'memberships',
  'participation',
  'results',
  'placements',
  'achievements',
  'activity',
  'eligibility',
  'suspensions',
  'history',
] as const;
type Section = (typeof sections)[number];
type Detail = {
  title: Title;
  profile: {
    id: string;
    handle: string | null;
    version: number;
    status: string;
  };
  progress: {
    profileComplete: boolean;
    handleEntered: boolean;
    handleConfirmed: boolean;
    verifiedMatches: number;
    activeTeams: number;
  };
  offset: number;
  hasMore: boolean;
} & Record<Section, Row[]>;
const labels: Record<Section, string> = {
  memberships: 'Teams',
  participation: 'Tournament entries',
  results: 'Verified matches',
  placements: 'Final placements',
  achievements: 'Achievements',
  activity: 'Team activity',
  eligibility: 'Eligibility checks',
  suspensions: 'Active suspensions',
  history: 'Handle history',
};
function rowText(section: Section, row: Row) {
  if (section === 'history')
    return `${row.action?.replaceAll('_', ' ')}${row.handle ? ` / ${row.handle}` : ''} — ${row.reason}`;
  if (section === 'eligibility')
    return `${row.checkpoint} / policy ${row.revision} / ${row.eligible ? 'passed' : 'requirements remaining'}${row.expiresAt && Date.parse(row.expiresAt) <= Date.now() ? ' / expired' : ''}`;
  if (section === 'suspensions') return `${row.scope} / ${row.reason}`;
  if (section === 'activity') return `${row.teamName} / ${row.type}`;
  if (section === 'memberships')
    return `${row.name} / ${row.leftAt ? 'previous member' : 'current team'}`;
  if (section === 'achievements')
    return `${row.category} / ${row.type?.replaceAll('_', ' ')} / ${row.name} / issued by ${row.issuer}`;
  return `${row.name} / ${row.category}${row.position || row.placement ? ` / #${row.position ?? row.placement}` : ''}${row.outcome ? ` / ${row.outcome}` : ''}${row.points != null ? ` / ${row.points} points` : ''}${row.progression ? ` / ${row.progression}` : ''}`;
}
export function PlayerGames() {
  const [titles, setTitles] = useState<Title[]>([]);
  const [total, setTotal] = useState(0);
  const [mine, setMine] = useState<{ gameId: string; title: Title }[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [until, setUntil] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      const catalogue = await api<{ items: Title[]; total: number }>('titles');
      setTitles(catalogue.items);
      setTotal(catalogue.total);
      try {
        const data = await api<{
          items: { gameId: string; title: Title }[];
          sessionExpiresAt: string;
        }>('profiles/mine');
        setMine(data.items);
        setSignedIn(true);
        setUntil(data.sessionExpiresAt);
      } catch (e) {
        if (!(e instanceof CatalogueError && e.status === 401)) throw e;
        setSignedIn(false);
        setMine([]);
      }
      setError('');
      setReady(true);
    } catch (e) {
      setError(message(e));
    }
  }
  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ items: Title[]; total: number }>('titles'),
      api<{
        items: { gameId: string; title: Title }[];
        sessionExpiresAt: string;
      }>('profiles/mine').catch((e) => {
        if (e instanceof CatalogueError && e.status === 401) return null;
        throw e;
      }),
    ])
      .then(([catalogue, profiles]) => {
        if (!active) return;
        setTitles(catalogue.items);
        setTotal(catalogue.total);
        setMine(profiles?.items ?? []);
        setSignedIn(!!profiles);
        setUntil(profiles?.sessionExpiresAt ?? '');
        setReady(true);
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
      setSignedIn(false);
      setMine([]);
      setDetail(null);
      setSelected('');
    };
    const check = () => {
      clearTimeout(timer);
      if (!until) return;
      const remaining = Date.parse(until) - Date.now();
      if (remaining <= 0) clear();
      else timer = setTimeout(clear, remaining);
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
  useEffect(() => {
    let active = true;
    if (selected)
      api<Detail>(`profiles/${selected}`)
        .then((d) => {
          if (active) setDetail(d);
        })
        .catch((e) => {
          if (active) setError(message(e));
        });
    return () => {
      active = false;
    };
  }, [selected]);
  async function choose(title: Title) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('profiles/select', { gameId: title.id });
      await load();
      setDetail(null);
      setSelected(title.id);
      setDetail(await api<Detail>(`profiles/${title.id}`));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveHandle(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError('');
    try {
      await api('profiles/handle', {
        gameId: selected,
        version: detail.profile.version,
        handle: new FormData(e.currentTarget).get('handle'),
      });
      const refreshed = await api<Detail>(`profiles/${selected}`);
      setDetail(refreshed);
      setNotice(
        refreshed.profile.status === 'confirmed'
          ? 'Handle unchanged. Confirmation kept.'
          : 'Handle sent for staff review.',
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    await load();
    if (selected)
      try {
        setDetail(await api<Detail>(`profiles/${selected}`));
      } catch (e) {
        setError(message(e));
      }
  }
  async function earlier() {
    if (!detail) return;
    setBusy(true);
    try {
      const next = await api<Detail>(
        `profiles/${selected}?offset=${detail.offset + 20}`,
      );
      const merged = { ...next };
      for (const key of sections) merged[key] = [...detail[key], ...next[key]];
      setDetail(merged);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="catalogue-workspace" aria-busy={busy}>
      {error && (
        <div className="auth-error" role="alert">
          {error}{' '}
          <button className="text-button" onClick={() => void refresh()}>
            Try again
          </button>
        </div>
      )}
      {notice && (
        <p className="auth-notice" role="status">
          {notice}
        </p>
      )}
      {!ready && !error && <p role="status">Opening the catalogue...</p>}
      {mine.length > 0 && (
        <label className="auth-fields">
          Your profiles
          <select
            aria-label="Your profiles"
            disabled={busy}
            value={selected}
            onChange={(e) => {
              setDetail(null);
              setSelected(e.target.value);
            }}
          >
            <option value="">Choose a title</option>
            {mine.map((p) => (
              <option key={p.gameId} value={p.gameId}>
                {p.title.name}
                {p.title.state !== 'published' ? ` / ${p.title.state}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected && !detail && <p role="status">Opening profile...</p>}
      {detail && (
        <section
          className="catalogue-profile"
          aria-label="Selected title profile"
        >
          <header className="section-heading">
            <div>
              <span className="eyebrow">PLAYER PROFILE</span>
              <h2>{detail.title.name}</h2>
            </div>
            <span className="status-pill">{detail.profile.status}</span>
          </header>
          <div className="catalogue-stats">
            <div>
              <strong>{detail.progress.verifiedMatches}</strong>
              <span>Verified matches</span>
            </div>
            <div>
              <strong>{detail.progress.activeTeams}</strong>
              <span>Active team</span>
            </div>
            <div>
              <strong>
                {detail.progress.handleConfirmed ? 'Confirmed' : detail.profile.status === 'rejected' ? 'Correction' : 'Pending'}
              </strong>
              <span>Handle review</span>
            </div>
          </div>
          {detail.title.state === 'published' ? (
            <form
              key={`${detail.profile.id}-${detail.profile.version}`}
              className="auth-fields catalogue-handle"
              onSubmit={(e) => void saveHandle(e)}
            >
              <label>
                Game handle
                <input
                  name="handle"
                  required
                  maxLength={80}
                  defaultValue={detail.profile.handle ?? ''}
                />
              </label>
              <button className="button" disabled={busy}>
                Submit handle
                <Icon name="arrow" />
              </button>
              <p className="muted">
                Changing your handle requires a new staff confirmation.
              </p>
            </form>
          ) : (
            <p>
              This title is {detail.title.state}. Your history is preserved.
            </p>
          )}
          <ul className="catalogue-checks">
            <li>
              {detail.progress.profileComplete ? 'Complete' : 'Remaining'} /
              Account profile
            </li>
            <li>
              {detail.progress.handleEntered ? 'Complete' : 'Remaining'} / Game
              handle
            </li>
            <li>
              {detail.progress.handleConfirmed ? 'Complete' : 'Remaining'} /
              Staff confirmation
            </li>
          </ul>
          <div className="catalogue-history">
            {sections.map((key) => (
              <details
                key={key}
                open={key === 'suspensions' && detail[key].length > 0}
              >
                <summary>
                  {labels[key]}
                  <span>
                    {detail[key].length}
                    <Icon name="arrow" size={16} />
                  </span>
                </summary>
                {detail[key].length ? (
                  <ul>
                    {detail[key].map((row) => {
                      const date =
                        row.createdAt ??
                        row.occurredAt ??
                        row.verifiedAt ??
                        row.evaluatedAt ??
                        row.joinedAt;
                      return (
                        <li key={row.id}>
                          <span>{rowText(key, row)}</span>
                          {date && (
                            <time dateTime={date}>
                              {new Date(date).toLocaleDateString()}
                            </time>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p>No records yet.</p>
                )}
              </details>
            ))}
          </div>
          {detail.hasMore && (
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => void earlier()}
            >
              Load earlier records
              <Icon name="refresh" />
            </button>
          )}
        </section>
      )}
      <section aria-labelledby="catalogue-heading">
        <div className="section-heading">
          <h2 id="catalogue-heading">Choose your games.</h2>
        </div>
        {ready && !titles.length && <p>No titles published yet.</p>}
        <div className="catalogue-grid">
          {titles.map((title) => (
            <article key={title.id} className="catalogue-card">
              <span className="catalogue-mark">
                <Icon name="arena" size={26} />
              </span>
              <h3>{title.name}</h3>
              {title.description && <p>{title.description}</p>}
              <span>
                {title.lineupSize} per lineup · {title.substitutes} substitutes
              </span>
              <p className="muted">
                {title.formats.map(formatName).join(' / ')}
              </p>
              {signedIn ? (
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => void choose(title)}
                >
                  {mine.some((p) => p.gameId === title.id)
                    ? 'Open profile'
                    : 'Add to my games'}
                  <Icon name="arrow" />
                </button>
              ) : (
                <Link className="button secondary" href="/sign-in">
                  Sign in to select
                  <Icon name="arrow" />
                </Link>
              )}
            </article>
          ))}
        </div>
        {titles.length < total && (
          <button
            className="button secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const next = await api<{ items: Title[] }>(
                  `titles?offset=${titles.length}`,
                );
                setTitles([...titles, ...next.items]);
              } catch (e) {
                setError(message(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            More titles
            <Icon name="arrow" />
          </button>
        )}
      </section>
    </div>
  );
}
