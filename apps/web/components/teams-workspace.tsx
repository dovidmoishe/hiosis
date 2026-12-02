"use client";
import { useEffect, useState } from "react";
import { RegistryControls } from "./team-history";
import Link from "next/link";
import { catalogueRequest, type Title } from "@/lib/catalogue-client";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { TeamReadiness } from "./readiness";
import { Icon } from "./icons";
import { VerifyStaff } from "./admin-controls";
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
  sessionExpiresAt: string;
};
export function TeamsWorkspace() {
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
    api<Workspace>("teams", "workspace")
      .then((d) => {
        if (active) setWorkspace(d);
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
      setWorkspace(null);
      setSelected(null);
    };
    const check = () => {
      clearTimeout(timer);
      if (!workspace) return;
      const left = Date.parse(workspace.sessionExpiresAt) - Date.now();
      if (left <= 0) clear();
      else timer = setTimeout(clear, left);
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
    <div className="catalogue-workspace" aria-busy={busy}>
      {error && (
        <p className="auth-error" role="alert">
          {error} <Link href="/sign-in">Sign in</Link>
          <button
            className="text-button"
            onClick={() => void refresh().catch((e) => setError(message(e)))}
          >
            Refresh
          </button>
        </p>
      )}
      {notice && (
        <p className="auth-notice" role="status">
          {notice}
        </p>
      )}
      {workspace && (
        <section className="team-mine">
          <div className="section-heading">
            <h2>Your teams.</h2>
            <Link href="/games">
              Manage game profiles
              <Icon name="arrow" />
            </Link>
          </div>
          <div className="catalogue-grid">
            {workspace.teams.map((t) => (
              <button
                className="catalogue-card catalogue-select"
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
                <strong>{t.name}</strong>
                <span>
                  {t.gameName} / {t.state}
                </span>
              </button>
            ))}
          </div>
          {!workspace.teams.length && (
            <p>No team yet. Create one or request to join.</p>
          )}
          <details className="team-create">
            <summary>
              Create a team
              <Icon name="add" />
            </summary>
            <form
              className="auth-fields"
              onSubmit={async (e) => {
                e.preventDefault();
                const input = Object.fromEntries(new FormData(e.currentTarget));
                setBusy(true);
                try {
                  const d = await api<{ id: string }>("teams", "create", input);
                  await refresh(d.id);
                  setError("");
                  setNotice("Team created. Invite your players.");
                } catch (e) {
                  setError(message(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                Team title
                <select name="gameId" aria-label="Team title" required>
                  <option value="">Choose a selected game</option>
                  {titles.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Team name
                <input name="name" minLength={2} maxLength={80} required />
              </label>
              <p className="muted">
                Complete your account profile and select this title in My games
                first.
              </p>
              <button className="button" disabled={busy}>
                Create team
                <Icon name="add" />
              </button>
            </form>
          </details>
        </section>
      )}
      {workspace && (
        <details className="team-inbox">
          <summary>
            Invitations & requests
            <Icon name="arrow" />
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
        <RegistryControls
          key={selected.team.id}
          id={selected.team.id}
          onChanged={() => void refresh()}
        />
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
              <Icon name="arrow" />
            </Link>
          </div>
          <p>
            {selected.team.gameName} / {current.length} of{" "}
            {selected.team.rosterMax} roster slots / minimum{" "}
            {selected.team.rosterMin}
          </p>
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
                  <Icon name="arrow" />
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
                <Icon name="arrow" />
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
          <details>
            <summary>
              Readiness & requirements
              <Icon name="arrow" />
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
              <Icon name="arrow" />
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
      <section>
        <h2>Find your team.</h2>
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
              value={search.query}
              maxLength={80}
              onChange={(e) => setSearch({ ...search, query: e.target.value })}
            />
          </label>
          <button className="button secondary" disabled={busy}>
            Search teams
            <Icon name="arrow" />
          </button>
        </form>
        <div className="catalogue-grid">
          {found.map((t) => (
            <article className="catalogue-card" key={t.id}>
              <h3>{t.name}</h3>
              <p>{t.gameName}</p>
              <Link href={`/teams/${t.id}`}>
                View team
                <Icon name="arrow" />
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
        <div className="catalogue-pagination">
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
        </div>
      </section>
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
export function PublicTeam({ id }: { id: string }) {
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
          <button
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
          </button>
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
