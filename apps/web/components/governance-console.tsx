'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { VerifyStaff } from './admin-controls';
import { Icon } from './icons';
type Person = { id: string; name: string };
type Org = {
  id: string;
  name: string;
  slug: string;
  status: string;
  canManage: boolean;
  titles: { id: string; gameId: string; name: string }[];
  staff: { id: string; userId: string; name: string; capability: string }[];
};
type Event = {
  id: string;
  name: string;
  matches: { id: string; ordinal: number; state: string }[];
  assignments?: {
    id: string;
    matchId: string;
    userId: string;
    name: string;
    role: string;
  }[];
  staff: { id: string; userId: string; capability: string }[];
};
type Workspace = {
  verified: boolean;
  organisations: Org[];
  tournaments: Event[];
  titles: Person[];
  people: Person[];
  recoveries: {
    id: string;
    userId: string;
    name: string;
    state: string;
    approvals?: { name: string; decision: string }[];
    publicKeyHash: string;
    credentials: { id: string; publicKeyHash: string }[];
    expiresAt: string;
  }[];
};
export function GovernanceConsole({
  platform = false,
}: {
  platform?: boolean;
}) {
  const [data, setData] = useState<Workspace | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [orgId, setOrgId] = useState('');
  const [eventId, setEventId] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  async function request(path: string, body?: unknown) {
    const res = await fetch(`/api/governance/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(30000),
    });
    const json = await res.json();
    if (!res.ok)
      throw new Error(
        res.status === 401
          ? 'Sign in to continue.'
          : (json.error?.message ?? 'Workspace unavailable'),
      );
    return json;
  }
  async function load() {
    try {
      setData(await request(platform ? 'platform' : 'workspace'));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connection interrupted');
    }
  }
  useEffect(() => {
    let active = true;
    request(platform ? 'platform' : 'workspace')
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [platform]);
  async function action(
    event: React.FormEvent<HTMLFormElement>,
    name: string,
    extra: Record<string, string> = {},
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    delete values.mode;
    delete values.operation;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request('command', { action: name, ...values, ...extra });
      setNotice('Change saved.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save');
    } finally {
      setBusy(false);
    }
  }
  const org = data?.organisations.find((o) => o.id === orgId);
  const tournament = data?.tournaments.find((t) => t.id === eventId);
  const reason = (
    <>
      <label>
        Reason
        <input name="reason" required minLength={8} maxLength={500} />
      </label>
    </>
  );
  const account = (
    <>
      <label>
        Staff account
        <select name="userId" required defaultValue="">
          <option value="">Select an account</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
  function lookup(scope: 'organisation' | 'tournament', id: string) {
    return (
      <form
        className="auth-fields"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            setPeople(
              (
                await request('people', {
                  scope,
                  id,
                  email: new FormData(e.currentTarget).get('email'),
                })
              ).items,
            );
            setNotice('Account search complete.');
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Search failed');
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Staff email
          <input name="email" type="email" required />
        </label>
        <button className="button secondary" disabled={busy}>
          Find account
          <Icon name="user" />
        </button>
      </form>
    );
  }
  if (!data)
    return (
      <section className="admin-panel">
        <h2>Workspace access.</h2>
        <p role={error ? 'alert' : 'status'}>
          {error || 'Opening workspace...'}
        </p>
        <Link href="/sign-in">Sign in</Link>
        <button className="text-button" onClick={() => void load()}>
          Try again
        </button>
      </section>
    );
  return (
    <div className="governance-console" aria-busy={busy}>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      {!data.verified && (
        <section className="admin-panel">
          <h2>Verify staff access.</h2>
          <p>Confirm your passkey to manage your organisation.</p>
          <VerifyStaff onVerified={() => void load()} />
          <Link className="admin-account-link" href="/dashboard">
            Manage passkeys
          </Link>
        </section>
      )}
      <section className="admin-panel">
        <h2>Your organisations</h2>
        {!data.organisations.length ? (
          <p>No organisations assigned.</p>
        ) : (
          <>
            <label className="auth-fields">
              Organisation
              <select
                aria-label="Organisation"
                value={orgId}
                onChange={(e) => {
                  setOrgId(e.target.value);
                  setPeople([]);
                }}
              >
                <option value="">Select organisation</option>
                {data.organisations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} / {o.status}
                  </option>
                ))}
              </select>
            </label>
            {org && (
              <>
                <h3>{org.name}</h3>
                <span className="status-pill">{org.status}</span>
                <p>
                  Authorised titles:{' '}
                  {org.titles.map((t) => t.name).join(', ') || 'None'}
                </p>
                {platform && (
                  <form
                    className="auth-fields"
                    onSubmit={(e) => {
                      const form = e.currentTarget;
                      const choice = String(
                        new FormData(form).get('operation'),
                      );
                      void action(e, choice, { id: org.id });
                    }}
                  >
                    <label>
                      Organisation status
                      <select name="operation">
                        <option value="organisation_approve">Approve</option>
                        <option value="organisation_suspend">Suspend</option>
                        <option value="organisation_restore">Restore</option>
                      </select>
                    </label>
                    {reason}
                    <button className="button secondary" disabled={busy}>
                      Update status
                    </button>
                  </form>
                )}
                {platform && org.status === 'approved' && (
                  <form
                    className="auth-fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = e.currentTarget;
                      const mode = String(new FormData(f).get('mode'));
                      void action(e, mode, { id: org.id });
                    }}
                  >
                    <label>
                      Title
                      <select aria-label="Title" name="gameId" required>
                        {data.titles.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Authorisation
                      <select name="mode">
                        <option value="title_allow">Allow</option>
                        <option value="title_revoke">Revoke</option>
                      </select>
                    </label>
                    {reason}
                    <button className="button" disabled={busy}>
                      Save title access
                    </button>
                  </form>
                )}
                {data.verified &&
                  org.canManage &&
                  org.status === 'approved' && (
                    <>
                      <form
                        className="auth-fields"
                        onSubmit={(e) =>
                          void action(e, 'organisation_profile', { id: org.id })
                        }
                      >
                        <label>
                          Organisation name
                          <input
                            name="name"
                            key={org.id + org.name}
                            defaultValue={org.name}
                            required
                            maxLength={80}
                          />
                        </label>
                        {reason}
                        <button className="button secondary" disabled={busy}>
                          Save profile
                        </button>
                      </form>
                      {lookup('organisation', org.id)}
                      <form
                        className="auth-fields"
                        onSubmit={(e) =>
                          void action(e, 'resource_grant', {
                            id: org.id,
                            scope: 'organisation',
                          })
                        }
                      >
                        {account}
                        <label>
                          Permission
                          <select name="capability">
                            <option>organisation:manage</option>
                            <option>staff:assign</option>
                            <option>tournaments:create</option><option>profiles:confirm</option>
                          </select>
                        </label>
                        {reason}
                        <button className="button" disabled={busy}>
                          Assign organisation staff
                        </button>
                      </form>
                      <ul className="admin-activity-list">
                        {org.staff.map((s) => (
                          <li key={s.id}>
                            <div>
                              <strong>{s.name}</strong>
                              <span>{s.capability}</span>
                              <form
                                className="auth-fields"
                                onSubmit={(e) =>
                                  void action(e, 'resource_revoke', {
                                    id: org.id,
                                    userId: s.userId,
                                    capability: s.capability,
                                    scope: 'organisation',
                                  })
                                }
                              >
                                {reason}
                                <button className="text-button" disabled={busy}>
                                  Revoke permission
                                </button>
                              </form>
                              <form
                                className="auth-fields"
                                onSubmit={(e) =>
                                  void action(e, 'member_remove', {
                                    id: org.id,
                                    userId: s.userId,
                                  })
                                }
                              >
                                {reason}
                                <button className="text-button" disabled={busy}>
                                  Remove member
                                </button>
                              </form>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
              </>
            )}
          </>
        )}
      </section>
      {platform && data.verified && (
        <details className="admin-panel task-disclosure">
          <summary>Create an organisation</summary>
          <form
            className="auth-fields"
            onSubmit={(e) => void action(e, 'organisation_create')}
          >
            <label>
              Name
              <input name="name" required maxLength={80} />
            </label>
            <label>
              Public slug
              <input
                name="slug"
                required
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                maxLength={80}
              />
            </label>
            <label>
              Owner
              <select name="userId" required>
                <option value="">Select owner</option>
                {data.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {reason}
            <button className="button" disabled={busy}>
              Create organisation
              <Icon name="add" />
            </button>
          </form>
        </details>
      )}
      {data.verified && (
        <section className="admin-panel">
          <h2>Tournament staff</h2>
          <label className="auth-fields">
            Tournament
            <select
              aria-label="Tournament"
              value={eventId}
              onChange={(e) => {
                setEventId(e.target.value);
                setPeople([]);
              }}
            >
              <option value="">Select tournament</option>
              {data.tournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {tournament && (
            <>
              {lookup('tournament', tournament.id)}
              <form
                className="auth-fields"
                onSubmit={(e) =>
                  void action(e, 'resource_grant', {
                    id: tournament.id,
                    scope: 'tournament',
                  })
                }
              >
                {account}
                <label>
                  Permission
                  <select aria-label="Role" name="capability">
                    {[
                      'tournament:manage',
                      'staff:assign',
                      'broadcast:publish',
                      'scores:edit',
                      'results:verify',
                      'disputes:resolve',
                      'achievements:issue',
                    ].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                {reason}
                <button className="button" disabled={busy}>
                  Assign tournament staff
                </button>
              </form>
              {tournament.staff.map((s) => (
                <form
                  key={s.id}
                  className="auth-fields"
                  onSubmit={(e) =>
                    void action(e, 'resource_revoke', {
                      id: tournament.id,
                      scope: 'tournament',
                      userId: s.userId,
                      capability: s.capability,
                    })
                  }
                >
                  <p>
                    {s.userId} / {s.capability}
                  </p>
                  {reason}
                  <button className="text-button" disabled={busy}>
                    Revoke tournament permission
                  </button>
                </form>
              ))}
              <h3>Match assignments</h3>
              {tournament.assignments?.map((s) => (
                <form
                  key={s.id}
                  className="auth-fields"
                  onSubmit={(e) =>
                    void action(e, 'match_revoke', {
                      id: s.matchId,
                      userId: s.userId,
                      capability: s.role,
                    })
                  }
                >
                  <p>
                    {s.name} / {s.role} / Match{' '}
                    {tournament.matches.find((m) => m.id === s.matchId)
                      ?.ordinal ?? s.matchId}
                  </p>
                  {reason}
                  <button className="text-button" disabled={busy}>
                    Revoke match assignment
                  </button>
                </form>
              ))}
              <form
                className="auth-fields"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = e.currentTarget;
                  const mode = String(new FormData(f).get('mode'));
                  void action(e, mode);
                }}
              >
                <label>
                  Match
                  <select aria-label="Match" name="id" required>
                    <option value="">Select match</option>
                    {tournament.matches.map((m) => (
                      <option key={m.id} value={m.id}>
                        Match {m.ordinal} / {m.state}
                      </option>
                    ))}
                  </select>
                </label>
                {account}
                <label>
                  Role
                  <select aria-label="Role" name="capability">
                    {[
                      'host',
                      'spectate',
                      'broadcast',
                      'audit',
                      'verify',
                      'resolve_dispute',
                    ].map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Assignment
                  <select name="mode">
                    <option value="match_assign">Assign</option>
                    <option value="match_revoke">Revoke</option>
                  </select>
                </label>
                {reason}
                <button className="button" disabled={busy}>
                  Save match assignment
                </button>
              </form>
            </>
          )}
        </section>
      )}
      {platform && (
        <details className="admin-panel task-disclosure">
          <summary>Recovery reviews</summary>
          <p>
            Verify identity independently before approving. Two different staff
            approvals are required.
          </p>
          {data.recoveries.map((r) => (
            <article key={r.id}>
              <h3>
                {r.name} / {r.state}
              </h3>
              <p>
                {r.approvals?.filter((a) => a.decision === 'approve').length ??
                  0}
                /2 approvals
              </p>
              {r.approvals?.map((a, i) => (
                <p key={i}>
                  {a.name}: {a.decision}
                </p>
              ))}
              <code className="identity-id">{r.id}</code>
              <p>Expires {r.expiresAt}</p>
              <p className="identity-id">Browser key: {r.publicKeyHash}</p>
              {r.credentials.map((c) => (
                <p className="identity-id" key={c.id}>
                  Passkey: {c.publicKeyHash}
                </p>
              ))}
              {['pending', 'approved'].includes(r.state) && (
                <form
                  className="auth-fields"
                  onSubmit={(e) =>
                    void action(e, 'recovery_decide', { id: r.id })
                  }
                >
                  <label>
                    Decision
                    <select name="decision">
                      <option value="approve">Approve</option>
                      <option value="reject">Reject</option>
                    </select>
                  </label>
                  {reason}
                  <button className="button secondary" disabled={busy}>
                    Record review
                  </button>
                </form>
              )}
            </article>
          ))}
        </details>
      )}
    </div>
  );
}
