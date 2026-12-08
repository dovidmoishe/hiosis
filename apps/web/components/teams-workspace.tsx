"use client";
import { useEffect, useRef, useState } from "react";
import { TeamChat } from "./team-chat";
import { RegistryControls } from "./team-history";
import Link from "next/link";
import { catalogueRequest, type Title } from "@/lib/catalogue-client";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { TeamReadiness } from "./readiness";
import { DisclosureIcon, Icon } from "./icons";
import { VerifyStaff } from "./admin-controls";
import { MAX_TIMER_MS } from "@/lib/timers";
type Member = {
  id: string;
  userId: string;
  name: string;
  leftAt: string | null;
  joinedAt: string;
};
type Offer = {
  id: string;
  teamId: string;
  name: string;
  state: string;
  expiresAt?: string;
};
type TeamSummary = {
  id: string;
  name: string;
  gameId: string;
  gameName: string;
  state: string;
  owner?: boolean;
};
type Detail = {
  team: TeamSummary & {
    ownerId: string;
    rosterMin: number;
    rosterMax: number;
    lineupSize: number;
    requiredActiveMembers: number;
  };
  version: number;
  canManage: boolean;
  owner: boolean;
  member: boolean;
  delegatedManager?: boolean;
  roster: Member[];
  membershipHistory?: Member[];
  history: { id: string; summary: string; createdAt: string }[];
  requests: { id: string; userId: string; name: string }[];
  invitations: { id: string; name: string; state: string }[];
  transfers: { id: string; toUserId: string; state: string }[];
};
type Workspace = {
  teams: TeamSummary[];
  invitations: Offer[];
  transfers: Offer[];
  requests: Offer[];
  sessionExpiresAt: string | null;
};
export function TeamsWorkspace({ hasSession }: { hasSession: boolean }) {
  const createDialog = useRef<HTMLDialogElement>(null);
  const [createError, setCreateError] = useState("");
  const [searched, setSearched] = useState(false);
  const [titles, setTitles] = useState<Title[]>([]);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [selected, setSelected] = useState<Detail | null>(null);
  const [found, setFound] = useState<TeamSummary[]>([]);
  const [more, setMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState({ gameId: "", query: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    catalogueRequest<{ items: Title[] }>("titles")
      .then((d) => {
        if (active) setTitles(d.items);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    if (hasSession) api<Workspace>("teams", "workspace")
      .then((d) => {
        if (active) setWorkspace(d);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [hasSession]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const clear = () => {
      setWorkspace(null);
      setSelected(null);
    };
    const check = () => {
      clearTimeout(timer);
      if (!workspace?.sessionExpiresAt) return;
      const left = Date.parse(workspace.sessionExpiresAt) - Date.now();
      if (left <= 0) clear();
      else timer = setTimeout(check, Math.min(left, MAX_TIMER_MS));
    };
    check();
    window.addEventListener("focus", check);
    window.addEventListener("hiosis:session-expired", clear);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("hiosis:session-expired", clear);
    };
  }, [workspace]);
  async function refresh(id = selected?.team.id) {
    setWorkspace(await api<Workspace>("teams", "workspace"));
    if (id) setSelected(await api<Detail>("teams", `detail/${id}`));
  }
  async function act(input: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ message: string }>("teams", "command", input);
      await refresh();
      setNotice(result.message);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function discover(page = 0) {
    setBusy(true);
    try {
      const params = new URLSearchParams({
        offset: String(page),
        ...(search.gameId ? { gameId: search.gameId } : {}),
        query: search.query,
      });
      const d = await api<{ items: TeamSummary[]; hasMore: boolean }>(
        "teams",
        `discover?${params}`,
      );
      setSearched(true);
      setFound(d.items);
      setMore(d.hasMore);
      setOffset(page);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const reason = (
    <label>
      Reason
      <input name="reason" required minLength={8} maxLength={500} />
    </label>
  );
  const base = selected ? { teamId: selected.team.id } : {};
  const current = selected?.roster.filter((m) => !m.leftAt) ?? [];
  return (
    <div className="catalogue-workspace team-desk" aria-busy={busy}>
      {error && (
        <p className="auth-error" role="alert">
          {error} {!workspace && <Link href="/sign-in">Sign in</Link>}
          <button
            className="text-button"
            onClick={() => void refresh().catch((e) => setError(message(e)))}
          >
            Refresh
          </button>
        </p>
      )}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      <div className="team-desk-layout">
        <div className="team-desk-main">
          {!hasSession && <section className="member-prompt"><h2>Sign in to create or join a team</h2><Link className="button" href="/sign-in?next=/teams">Sign in</Link></section>}
          {workspace && (
            <section className="team-mine">
              <header className="team-list-heading">
                <h2>Your teams</h2>
                <button type="button" className="button" onClick={() => {
                  setCreateError("");
                  createDialog.current?.showModal();
                }}>
                  <Icon name="add" size={16} /> Create a team
                </button>
              </header>
              <div className="team-list">
                {workspace.teams.map((t) => (
                  <button
                    className="team-list-entry"
                    aria-pressed={selected?.team.id === t.id}
                    disabled={busy}
                    key={t.id}
                    onClick={() => {
                      setBusy(true);
                      api<Detail>("teams", `detail/${t.id}`)
                        .then(setSelected)
                        .catch((e) => setError(message(e)))
                        .finally(() => setBusy(false));
                    }}
                  >
                    <span className="team-monogram" aria-hidden="true">{t.name.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase()}</span>
                    <span className="team-list-name"><strong>{t.name}</strong><small>{t.gameName}</small></span>
                    <span className="team-list-state">{t.state}</span>
                  </button>
                ))}
                {!workspace.teams.length && <p className="team-list-empty">You haven’t joined a team yet.</p>}
              </div>
              <Link className="team-games-link" href="/games">Manage game profiles</Link>
              <dialog className="team-dialog" ref={createDialog} aria-labelledby="team-dialog-title"
                onCancel={(event) => { if (busy) event.preventDefault(); }}>
                <header>
                  <h2 id="team-dialog-title">Create a team</h2>
                  <button type="button" className="team-dialog-close" aria-label="Close dialog"
                    disabled={busy} onClick={() => createDialog.current?.close()}>×</button>
                </header>
                <form
                  className="auth-fields"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const input = Object.fromEntries(new FormData(form));
                    setCreateError("");
                    setBusy(true);
                    try {
                      await catalogueRequest("profiles/select", { gameId: input.gameId });
                      const d = await api<{ id: string }>("teams", "create", input);
                      createDialog.current?.close();
                      form.reset();
                      setError("");
                      setNotice("Team created. Invite your players.");
                      await refresh(d.id);
                    } catch (e) {
                      if (createDialog.current?.open) setCreateError(message(e));
                      else setError(message(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <div className="team-dialog-field">
                    <label htmlFor="new-team-game">Game</label>
                    <select id="new-team-game" name="gameId" required aria-describedby="team-game-note">
                      <option value="">Choose a game</option>
                      {titles.map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  </div>
                  <p className="team-field-note" id="team-game-note">This game will appear in My games.</p>
                  <label>
                    Team name
                    <input name="name" minLength={2} maxLength={80} required />
                  </label>
                  {createError && <p className="auth-error" role="alert">{createError}</p>}
                  <footer><button className="button" disabled={busy}>{busy ? "Creating…" : "Create team"}</button></footer>
                </form>
              </dialog>
            </section>
          )}
          {workspace && (
            <details className="team-inbox">
              <summary>
                Invitations & requests
                <DisclosureIcon />
              </summary>
              {!workspace.invitations.length &&
                !workspace.transfers.length &&
                !workspace.requests.length && <p>Your inbox is clear.</p>}
              {workspace.invitations.map((i) => (
                <article className="team-inbox-item" key={i.id}>
                  <h3>{i.name}</h3>
                  <p>
                    Invitation / {i.state}
                    {i.expiresAt
                      ? ` / expires ${new Date(i.expiresAt).toLocaleString()}`
                      : ""}
                  </p>
                  {i.state === "pending" && (
                    <div className="catalogue-pagination">
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void act({
                            action: "invite_accept",
                            teamId: i.teamId,
                            id: i.id,
                          })
                        }
                      >
                        Accept invitation
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          void act({
                            action: "invite_reject",
                            teamId: i.teamId,
                            id: i.id,
                          })
                        }
                      >
                        Decline invitation
                      </button>
                    </div>
                  )}
                </article>
              ))}
              {workspace.transfers.map((t) => (
                <article className="team-inbox-item" key={t.id}>
                  <h3>{t.name}</h3>
                  <p>
                    Ownership offer / {t.state}. Acceptance requires a recent
                    sign-in.
                  </p>
                  {t.state === "pending" && (
                    <div className="catalogue-pagination">
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void act({
                            action: "transfer_accept",
                            teamId: t.teamId,
                            id: t.id,
                          })
                        }
                      >
                        Accept ownership
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          void act({
                            action: "transfer_reject",
                            teamId: t.teamId,
                            id: t.id,
                          })
                        }
                      >
                        Reject ownership
                      </button>
                    </div>
                  )}
                </article>
              ))}
              {workspace.requests.map((r) => (
                <article className="team-inbox-item" key={r.id}>
                  <h3>{r.name}</h3>
                  <p>Join request pending</p>
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      void act({
                        action: "request_withdraw",
                        teamId: r.teamId,
                        id: r.id,
                      })
                    }
                  >
                    Withdraw request
                  </button>
                </article>
              ))}
            </details>
          )}
          {selected && (
            <section className="catalogue-profile" aria-label="Selected team">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">TEAM CONTROL</span>
                  <h2>{selected.team.name}</h2>
                </div>
                <Link href={`/teams/${selected.team.id}`}>
                  Public profile
                </Link>
              </div>
              <p>
                {selected.team.gameName} / {current.length} of{" "}
                {selected.team.rosterMax} roster slots / minimum{" "}
                {selected.team.rosterMin}
              </p>
              {selected.member && <TeamChat key={selected.team.id} teamId={selected.team.id} name={selected.team.name} title={selected.team.gameName}/>}
              <ul className="team-roster">
                {current.map((m) => (
                  <li key={m.id}>
                    <strong>{m.name}</strong>
                    <span>
                      {m.userId === selected.team.ownerId ? "Owner" : "Player"}
                    </span>
                    {selected.canManage && m.userId !== selected.team.ownerId && (
                      <details>
                        <summary>Remove player</summary>
                        <form
                          className="auth-fields"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void act({
                              action: "remove",
                              ...base,
                              userId: m.userId,
                              reason: new FormData(e.currentTarget).get("reason"),
                            });
                          }}
                        >
                          {reason}
                          <button className="text-button" disabled={busy}>
                            Confirm removal
                          </button>
                        </form>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
              {selected.delegatedManager && !selected.canManage && (
                <VerifyStaff
                  onVerified={() =>
                    void refresh().catch((e) => setError(message(e)))
                  }
                />
              )}
              {selected.canManage && (
                <div className="team-owner-tools">
                  <details>
                    <summary>
                      Team settings
                      <DisclosureIcon />
                    </summary>
                    <form
                      className="auth-fields"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void act({
                          action: "rename",
                          ...base,
                          version: selected.version,
                          ...Object.fromEntries(new FormData(e.currentTarget)),
                        });
                      }}
                    >
                      <label>
                        New team name
                        <input
                          name="name"
                          required
                          minLength={2}
                          maxLength={80}
                          defaultValue={selected.team.name}
                          key={selected.version}
                        />
                      </label>
                      {reason}
                      <button className="button secondary" disabled={busy}>
                        Rename team
                      </button>
                    </form>
                  </details>
                  <form
                    className="auth-fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act({
                        action: "invite",
                        ...base,
                        email: new FormData(e.currentTarget).get("email"),
                      });
                    }}
                  >
                    <label>
                      Player email
                      <input name="email" type="email" required />
                    </label>
                    <button className="button" disabled={busy}>
                      Invite player
                      <Icon name="add" />
                    </button>
                  </form>
                  {selected.invitations.map((i) => (
                    <p key={i.id}>
                      {i.name} / {i.state}
                      {i.state === "pending" && (
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() =>
                            void act({ action: "invite_cancel", ...base, id: i.id })
                          }
                        >
                          Cancel invitation
                        </button>
                      )}
                    </p>
                  ))}
                  {selected.requests.map((r) => (
                    <article className="team-inbox-item" key={r.id}>
                      <h3>{r.name} wants to join</h3>
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void act({ action: "request_approve", ...base, id: r.id })
                        }
                      >
                        Approve join request
                      </button>
                      <form
                        className="auth-fields"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void act({
                            action: "request_reject",
                            ...base,
                            id: r.id,
                            reason: new FormData(e.currentTarget).get("reason"),
                          });
                        }}
                      >
                        {reason}
                        <button className="text-button" disabled={busy}>
                          Reject request
                        </button>
                      </form>
                    </article>
                  ))}
                </div>
              )}
              {selected.owner && (
                <details>
                  <summary>
                    Transfer ownership
                    <DisclosureIcon />
                  </summary>
                  <form
                    className="auth-fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act({
                        action: "transfer_propose",
                        ...base,
                        ...Object.fromEntries(new FormData(e.currentTarget)),
                      });
                    }}
                  >
                    <label>
                      New owner
                      <select name="userId" aria-label="New owner" required>
                        <option value="">Choose a current member</option>
                        {current
                          .filter((m) => m.userId !== selected.team.ownerId)
                          .map((m) => (
                            <option key={m.userId} value={m.userId}>
                              {m.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    {reason}
                    <button className="button secondary" disabled={busy}>
                      Offer ownership
                    </button>
                  </form>
                  {selected.transfers.map((t) => (
                    <button
                      className="text-button"
                      disabled={busy}
                      key={t.id}
                      onClick={() =>
                        void act({ action: "transfer_cancel", ...base, id: t.id })
                      }
                    >
                      Cancel ownership offer
                    </button>
                  ))}
                </details>
              )}
              {selected.member && !selected.owner && (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => void act({ action: "leave", ...base })}
                >
                  Leave team
                </button>
              )}
              {selected.owner && selected.team.state === "inactive" && (
                <details>
                  <summary>
                    Disband team
                    <DisclosureIcon />
                  </summary>
                  <p>
                    Ends every membership and archives the team so its players
                    can join or create another team. History is preserved.
                  </p>
                  <form
                    className="auth-fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act({
                        action: "disband",
                        ...base,
                        reason: new FormData(e.currentTarget).get("reason"),
                      });
                    }}
                  >
                    {reason}
                    <button className="button secondary" disabled={busy}>
                      Disband team
                    </button>
                  </form>
                </details>
              )}
              <details>
                <summary>
                  Readiness & requirements
                  <DisclosureIcon />
                </summary>
                <TeamReadiness
                  key={`${selected.team.id}-${selected.version}`}
                  teamId={selected.team.id}
                  gameId={selected.team.gameId}
                />
              </details>
              <details>
                <summary>
                  Membership history
                  <DisclosureIcon />
                </summary>
                {(
                  selected.membershipHistory ??
                  selected.roster.filter((m) => m.leftAt)
                ).map((m) => (
                  <p key={m.id}>
                    {m.name} / {new Date(m.joinedAt).toLocaleDateString()} –{" "}
                    {m.leftAt ? new Date(m.leftAt).toLocaleDateString() : "current"}
                  </p>
                ))}
              </details>
            </section>
          )}
          {selected && (
            <RegistryControls
              key={selected.team.id}
              id={selected.team.id}
              onChanged={() => void refresh()}
            />
          )}
        </div>
        <section className="team-discovery">
          <h2>Find a team</h2>
          <form
            className="auth-fields team-search"
            onSubmit={(e) => {
              e.preventDefault();
              void discover();
            }}
          >
            <label>
              Search title
              <select
                aria-label="Search title"
                value={search.gameId}
                onChange={(e) => setSearch({ ...search, gameId: e.target.value })}
              >
                <option value="">All titles</option>
                {titles.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Team search
              <input
                placeholder="Search by team name"
                value={search.query}
                maxLength={80}
                onChange={(e) => setSearch({ ...search, query: e.target.value })}
              />
            </label>
            <button className="button secondary" disabled={busy}>
              Search teams
            </button>
          </form>
          <div className="catalogue-grid">
            {found.map((t) => (
              <article className="catalogue-card" key={t.id}>
                <h3>{t.name}</h3>
                <p>{t.gameName}</p>
                <Link href={`/teams/${t.id}`}>
                  View team
                </Link>
                {workspace && (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => void act({ action: "request", teamId: t.id })}
                  >
                    Request to join
                  </button>
                )}
              </article>
            ))}
          </div>
          {searched && !found.length && <p role="status">No teams match your search.</p>}
          {(offset > 0 || more) && <div className="catalogue-pagination">
            <button
              className="text-button"
              disabled={!offset || busy}
              onClick={() => void discover(offset - 20)}
            >
              Previous teams
            </button>
            <button
              className="text-button"
              disabled={!more || busy}
              onClick={() => void discover(offset + 20)}
            >
              More teams
            </button>
          </div>}
        </section>
      </div>
    </div>
  );
}
type PublicDetail = Detail & {
  hasMore: boolean;
  placements: {
    id: string;
    name: string;
    category: string;
    position: number;
  }[];
  achievements: {
    id: string;
    name: string;
    type: string;
    category: string;
    issuer: string;
  }[];
};
export function PublicTeam({ id, hasSession }: { id: string; hasSession: boolean }) {
  const [data, setData] = useState<PublicDetail | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api<PublicDetail>("teams", `public/${id}?offset=${offset}`)
      .then((d) => {
        if (active) {
          setData(d);
          setError("");
        }
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [id, offset]);
  return (
    <div className="catalogue-workspace">
      {error && (
        <p className="auth-error" role="alert">
          {error} <Link href="/sign-in">Sign in</Link>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {data && (
        <section className="catalogue-profile">
          <h2>{data.team.name}</h2>
          <p>
            {data.team.gameName} / {data.team.state}
          </p>
          <ul className="team-roster">
            {data.roster.map((m) => (
              <li key={m.id}>
                {m.name}
                {m.userId === data.team.ownerId ? " / Owner" : ""}
              </li>
            ))}
          </ul>
          {hasSession ? <button
            className="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const d = await api<{ message: string }>("teams", "command", {
                  action: "request",
                  teamId: id,
                });
                setNotice(d.message);
                setError("");
              } catch (e) {
                setError(message(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Request membership
            <Icon name="add" />
          </button> : <Link className="button" href={{pathname: "/sign-in", query: { next: `/teams/${id}` }}}>Sign in to request membership</Link>}
          <h3>Team history</h3>
          {data.history.map((e) => (
            <p key={e.id}>
              {e.summary} / {new Date(e.createdAt).toLocaleDateString()}
            </p>
          ))}
          <h3>Previous members</h3>
          {!data.membershipHistory?.length && (
            <p>No earlier membership on this page.</p>
          )}
          {data.membershipHistory?.map((m) => (
            <p key={m.id}>
              {m.name} / {new Date(m.joinedAt).toLocaleDateString()} to{" "}
              {m.leftAt ? new Date(m.leftAt).toLocaleDateString() : "current"}
            </p>
          ))}
          <h3>Final placements</h3>
          {!data.placements.length && (
            <p>No published placements on this page.</p>
          )}
          {data.placements.map((p) => (
            <p key={p.id}>
              {p.name} / {p.category} / place {p.position}
            </p>
          ))}
          <h3>Achievements</h3>
          {!data.achievements.length && (
            <p>No issued achievements on this page.</p>
          )}
          {data.achievements.map((a) => (
            <p key={a.id}>
              {a.name} / {a.type} / {a.category} / issued by {a.issuer}
            </p>
          ))}
          <div className="catalogue-pagination">
            <button
              className="text-button"
              disabled={!offset}
              onClick={() => setOffset(offset - 20)}
            >
              Newer history
            </button>
            <button
              className="text-button"
              disabled={!data.hasMore}
              onClick={() => setOffset(offset + 20)}
            >
              Earlier history
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
