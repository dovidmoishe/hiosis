"use client";
import { MarketSettings } from "./market-settings";
import { LateEntryForm } from "./late-entry-form";
import Link from "next/link";
import { useEffect, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { catalogueRequest, type Title } from "@/lib/catalogue-client";
import { DisclosureIcon, Icon } from "./icons";
import { VerifyStaff } from "./admin-controls";
type Event = {
  id: string;
  name: string;
  gameId: string;
  category: string;
  state: string;
  version: number;
  capacity: number;
  registrationClosesAt: string;
  startsAt: string;
};
type Policy = { id: string; revision: number; requirements: { mode: string } };
type Application = {
  application: {
    id: string;
    teamId: string;
    state: string;
    submittedAt: string;
    decisionReason: string | null;
  };
  teamName: string;
};
export function CompetitionWorkspace() {
  const [items, setItems] = useState<Event[]>([]),
    [canLateOverride, setCanLateOverride] = useState(false),
    [managed, setManaged] = useState<Event[]>([]),
    [titles, setTitles] = useState<Title[]>([]),
    [policies, setPolicies] = useState<Policy[]>([]),
    [gameId, setGame] = useState(""),
    [selected, setSelected] = useState<Event | null>(null),
    [queue, setQueue] = useState<Application[]>([]),
    [mine, setMine] = useState<Application[]>([]),
    [offers, setOffers] = useState<
      { id: string; state: string; teamId: string; expiresAt: string }[]
    >([]),
    [teams, setTeams] = useState<
      { id: string; name: string; gameId: string }[]
    >([]),
    [teamId, setTeam] = useState(""),
    [roster, setRoster] = useState<{ userId: string; name: string }[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [rules, setRules] = useState<Record<string, unknown> | null>(null);
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [orgs, setOrgs] = useState<{ id: string; name: string }[]>([]);
  const [seasons, setSeasons] = useState<
    { id: string; name: string; gameId: string }[]
  >([]);
  useEffect(() => {
    fetch("/api/governance/workspace", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) =>
        setOrgs(
          (d.organisations ?? []).filter(
            (o: { status: string }) => o.status === "approved",
          ),
        ),
      )
      .catch(() => {});
    api<{ seasons: typeof seasons; canLateOverride: boolean }>(
      "competitions",
      "workspace",
    )
      .then((d) => {
        setSeasons(d.seasons);
        setCanLateOverride(d.canLateOverride);
      })
      .catch(() => {});
  }, []);
  async function refresh() {
    setItems((await api<{ items: Event[] }>("competitions", "list")).items);
    try {
      const workspace = await api<{
        items: Event[];
        seasons: typeof seasons;
        canLateOverride: boolean;
      }>("competitions", "workspace");
      setManaged(workspace.items);
      setSeasons(workspace.seasons);
      setCanLateOverride(workspace.canLateOverride);
    } catch {
      /* anonymous discovery */
    }
  }
  useEffect(() => {
    api<{ items: Event[] }>("competitions", "list")
      .then((d) => setItems(d.items))
      .catch((e) => setError(message(e)));
    api<{ items: Event[] }>("competitions", "workspace")
      .then((d) => setManaged(d.items))
      .catch(() => {});
    catalogueRequest<{ items: Title[] }>("titles")
      .then((d) => setTitles(d.items))
      .catch((e) => setError(message(e)));
    api<{ teams: typeof teams }>("teams", "workspace")
      .then((d) => setTeams(d.teams))
      .catch(() => {});
    const clear = () => {
      setManaged([]);
      setCanLateOverride(false);
      setQueue([]);
      setMine([]);
      setOffers([]);
      setTeams([]);
      setRoster([]);
    };
    window.addEventListener("hiosis:session-expired", clear);
    return () => window.removeEventListener("hiosis:session-expired", clear);
  }, []);
  async function select(e: Event) {
    setSelected(e);
    setError("");
    setRules(null);
    setQueue([]);
    setMine([]);
    setOffers([]);
    try {
      const d = await api<{ rules: { rules: Record<string, unknown> } }>(
        "competitions",
        `public/${e.id}`,
      );
      setRules(d.rules.rules);
    } catch {
      /* draft */
    }
    try {
      const d = await api<{
        items: Application[];
        offers: typeof offers;
      }>("competitions", `mine/${e.id}`);
      setMine(d.items);
      setOffers(d.offers);
    } catch {
      /* sign in */
    }
    try {
      setQueue(
        (await api<{ items: Application[] }>("competitions", `queue/${e.id}`))
          .items,
      );
    } catch (err) {
      if (managed.some((m) => m.id === e.id)) setError(message(err));
    }
  }
  async function act(path: string, body: unknown) {
    setBusy(true);
    setError("");
    try {
      const d = await api<{ blocked?: boolean }>("competitions", path, body);
      setNotice(
        d.blocked
          ? "Requirements are not met. Review team readiness."
          : "Saved.",
      );
      await refresh();
      if (selected) {
        const current = (
          await api<{ items: Event[] }>("competitions", "workspace")
        ).items.find((e) => e.id === selected.id);
        if (current) await select(current);
        else await select(selected);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const number = (
    name: string,
    label: string,
    min: number,
    max: number,
    value: number,
  ) => (
    <label>
      {label}
      <input
        name={name}
        type="number"
        required
        min={min}
        max={max}
        defaultValue={Number(editing?.[name] ?? value)}
      />
    </label>
  );
  const reason = (
    <label>
      Decision reason
      <input name="reason" required minLength={8} maxLength={500} />
    </label>
  );
  const rows = [
    ...managed,
    ...items.filter((e) => !managed.some((m) => m.id === e.id)),
  ];
  return (
    <div className="catalogue-workspace" aria-busy={busy}>
      {error && (
        <div className="auth-error" role="alert">
          {error}
          <VerifyStaff
            onVerified={() => refresh().catch((e) => setError(message(e)))}
          />
        </div>
      )}
      {notice && (
        <p role="status" className="workspace-notice">
          {notice}
        </p>
      )}
      <div className="catalogue-grid">
        {rows.map((e) => (
          <button
            key={e.id}
            className="catalogue-card catalogue-select"
            onClick={() => void select(e)}
          >
            <strong>{e.name}</strong>
            <span>
              {e.category} / {e.state.replaceAll("_", " ")}
            </span>
            <span>{new Date(e.startsAt).toLocaleString()}</span>
          </button>
        ))}
      </div>
      {!rows.length && <p>No published tournaments yet.</p>}
      <details className="team-create">
        <summary>Create an official season <DisclosureIcon /></summary>
        <form
          className="auth-fields"
          onSubmit={(e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(e.currentTarget));
            void act("season", {
              ...f,
              startsAt: new Date(String(f.startsAt)).toISOString(),
              endsAt: new Date(String(f.endsAt)).toISOString(),
            });
          }}
        >
          <label>
            Season title
            <select name="gameId" aria-label="Title" required>
              {titles.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Season name
            <input name="name" minLength={2} maxLength={100} required />
          </label>
          <label>
            Season starts
            <input name="startsAt" type="datetime-local" required />
          </label>
          <label>
            Season ends
            <input name="endsAt" type="datetime-local" required />
          </label>
          {reason}
          <button className="button secondary" disabled={busy}>
            Create official season
          </button>
        </form>
      </details>
      <details className="team-create">
        <summary>
          Create a tournament
          <DisclosureIcon />
        </summary>
        <form
          key={String(editing?.id ?? "new")}
          className="auth-fields"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const data = Object.fromEntries(f) as Record<string, unknown>;
            for (const k of [
              "capacity",
              "rosterMin",
              "rosterMax",
              "lineupSize",
            ])
              data[k] = Number(data[k]);
            for (const k of [
              "registrationOpensAt",
              "registrationClosesAt",
              "participantLockAt",
              "startsAt",
            ])
              data[k] = new Date(String(data[k])).toISOString();
            if (!data.organisationId) delete data.organisationId;
            if (!data.seasonId) delete data.seasonId;
            data.rules = {
              waitingList: f.has("waitingList"),
              broadcastRequired: f.has("broadcastRequired"),
              teamsPerHeat: Number(f.get("teamsPerHeat")),
              advance: Number(f.get("advance")),
              matchesPerStage: Number(f.get("matchesPerStage")),
              offerHours: Number(f.get("offerHours")),
              noShowMinutes: Number(f.get("noShowMinutes")),
              appealMinutes: Number(f.get("appealMinutes")),
              placementPoints: String(f.get("placementPoints"))
                .split(",")
                .map(Number),
              drawMethod: f.get("drawMethod"),
              byes: f.has("byes"),
              allowEmergencySubstitutions: f.has("allowEmergencySubstitutions"),
              maxEmergencySubstitutions: Number(
                f.get("maxEmergencySubstitutions"),
              ),
              issuerName: f.get("issuerName"),
              achievementTypes: f.getAll("achievementTypes"),
              disqualificationRule: f.get("disqualificationRule"),
            };
            for (const k of [
              "waitingList",
              "broadcastRequired",
              "teamsPerHeat",
              "advance",
              "matchesPerStage",
              "offerHours",
              "noShowMinutes",
              "appealMinutes",
              "placementPoints",
              "drawMethod",
              "byes",
              "allowEmergencySubstitutions",
              "maxEmergencySubstitutions",
              "issuerName",
              "achievementTypes",
              "disqualificationRule",
            ])
              delete data[k];
            if (editing) {
              data.id = editing.id;
              data.version = editing.version;
            }
            void act("save", data);
          }}
        >
          <label>
            Tournament name
            <input
              name="name"
              defaultValue={String(editing?.name ?? "")}
              required
              minLength={2}
              maxLength={100}
            />
          </label>
          <label>
            Description
            <textarea
              name="description"
              defaultValue={String(editing?.description ?? "")}
              required
              minLength={8}
              maxLength={3000}
            />
          </label>
          <label>
            Title
            <select
              name="gameId"
              aria-label="Title"
              required
              value={gameId}
              onChange={async (e) => {
                setGame(e.target.value);
                setPolicies(
                  (
                    await api<{ items: Policy[] }>(
                      "eligibility",
                      `policies?gameId=${e.target.value}`,
                    )
                  ).items,
                );
              }}
            >
              <option value="">Choose a title</option>
              {titles.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Organiser category
            <select
              name="category"
              defaultValue={String(editing?.category ?? "community")}
            >
              <option value="community">Community-organised</option>
              <option value="official">Official Hiosis</option>
              <option value="publisher">Game-organised</option>
            </select>
          </label>
          <label>
            Organisation
            <select
              name="organisationId"
              defaultValue={String(editing?.organisationId ?? "")}
            >
              <option value="">No publisher organisation</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Official season
            <select
              name="seasonId"
              defaultValue={String(editing?.seasonId ?? "")}
            >
              <option value="">Standalone event</option>
              {seasons
                .filter((s) => s.gameId === gameId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Eligibility policy
            <select
              name="policyId"
              aria-label="Eligibility policy"
              defaultValue={String(editing?.policyId ?? "")}
              required
            >
              <option value="">Choose published requirements</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.requirements.mode} / v{p.revision}
                </option>
              ))}
            </select>
          </label>
          <label>
            Format
            <select name="format">
              <option value="single_elimination">Single elimination</option>
              <option value="placement_heats">Placement heats</option>
            </select>
          </label>
          <div className="catalogue-form-grid">
            {number("capacity", "Team capacity", 2, 4096, 16)}
            {number("rosterMin", "Minimum roster", 1, 100, 1)}
            {number("rosterMax", "Maximum roster", 1, 100, 2)}
            {number("lineupSize", "Match lineup", 1, 100, 1)}
            {[
              "registrationOpensAt",
              "registrationClosesAt",
              "participantLockAt",
              "startsAt",
            ].map((key, index) => (
              <label key={key}>
                {
                  [
                    "Applications open",
                    "Applications close",
                    "Participant lock",
                    "Competition start",
                  ][index]
                }
                <input
                  name={key}
                  type="datetime-local"
                  required
                  defaultValue={
                    editing?.[key]
                      ? new Date(
                          +new Date(String(editing[key])) -
                            new Date().getTimezoneOffset() * 60000,
                        )
                          .toISOString()
                          .slice(0, 16)
                      : undefined
                  }
                />
              </label>
            ))}
          </div>
          <p className="muted">
            Dates use your local timezone. Published rules and the roster policy
            are frozen. Community publication requires platform moderation.
          </p>
          <details>
            <summary>Admission and format settings</summary>
            <label>
              Placement points (first place onward)
              <input name="placementPoints" required defaultValue="10,6,3,1" />
            </label>
            <label>
              Draw method
              <select name="drawMethod">
                <option value="random">Recorded random draw</option>
                <option value="seeded">Published seeding</option>
                <option value="manual">Reviewed manual placements</option>
              </select>
            </label>
            <label>
              <input name="byes" type="checkbox" defaultChecked />
              Allow byes for uneven fields
            </label>
            <label>
              <input name="allowEmergencySubstitutions" type="checkbox" />
              Permit reviewed emergency substitutions
            </label>
            {number(
              "maxEmergencySubstitutions",
              "Maximum emergency substitutions",
              0,
              100,
              0,
            )}
            <label>
              Achievement issuer display name
              <input
                name="issuerName"
                minLength={2}
                maxLength={80}
                required
                defaultValue="Tournament organiser"
              />
            </label>
            <label>
              Disqualification policy
              <input
                name="disqualificationRule"
                minLength={8}
                maxLength={500}
                required
                defaultValue="Staff-confirmed rule violation"
              />
            </label>
            <fieldset>
              <legend>Permitted awards</legend>
              {["placement", "participation", "qualification", "champion"].map(
                (type) => (
                  <label key={type}>
                    <input
                      name="achievementTypes"
                      type="checkbox"
                      value={type}
                      defaultChecked={
                        Array.isArray(editing?.achievementTypes)
                          ? editing.achievementTypes.includes(type)
                          : type === "placement"
                      }
                    />
                    {type.charAt(0).toUpperCase() + type.slice(1)}
                  </label>
                ),
              )}
            </fieldset>
            <p className="muted">
              Tied cutoffs require an additional staff-audited match. Awards
              require separately approved issuer authority.
            </p>
            <div className="catalogue-form-grid">
              {number("teamsPerHeat", "Teams per heat", 2, 100, 4)}
              {number("advance", "Teams advancing per heat", 1, 99, 2)}
              {number("matchesPerStage", "Matches per stage", 1, 100, 1)}
              {number("offerHours", "Waiting offer expiry (hours)", 1, 168, 24)}
              {number("noShowMinutes", "No-show grace (minutes)", 0, 120, 10)}
              {number("appealMinutes", "Appeal window (minutes)", 1, 1440, 30)}
            </div>
            <label>
              <input name="waitingList" type="checkbox" defaultChecked />
              Enable waiting list
            </label>
            <label>
              <input name="broadcastRequired" type="checkbox" />
              Broadcast required
            </label>
          </details>
          {reason}
          <button className="button" disabled={busy}>
            Save tournament draft
            <Icon name="add" />
          </button>
        </form>
      </details>
      {selected && (
        <section className="catalogue-profile">
          <h2>{selected.name}</h2>
          {managed.some(e => e.id === selected.id) && <MarketSettings key={`market-${selected.id}`} id={selected.id} />}
          {selected.state !== "draft" && (
            <Link className="text-link" href={`/tournaments/${selected.id}`}>
              Open public tournament
            </Link>
          )}
          {selected.state === "draft" && (
            <button
              className="text-button"
              onClick={async () => {
                try {
                  const d = await api<{
                    event: Event;
                    rules: {
                      eligibilityPolicyId: string;
                      rosterMin: number;
                      rosterMax: number;
                      lineupSize: number;
                      format: string;
                    };
                  }>("competitions", `manage/${selected.id}`);
                  setEditing({
                    ...d.event,
                    ...d.rules,
                    policyId: d.rules.eligibilityPolicyId,
                    id: d.event.id,
                  });
                  setGame(d.event.gameId);
                  setPolicies(
                    (
                      await api<{ items: Policy[] }>(
                        "eligibility",
                        `policies?gameId=${d.event.gameId}`,
                      )
                    ).items,
                  );
                  setNotice("Draft loaded in the tournament form.");
                } catch (e) {
                  setError(message(e));
                }
              }}
            >
              Edit draft
            </button>
          )}
          <p>
            {selected.category} / {selected.state.replaceAll("_", " ")} /{" "}
            {selected.capacity} places
          </p>
          <p>
            Applications close{" "}
            {new Date(selected.registrationClosesAt).toLocaleString()}
          </p>
          {rules && (
            <details>
              <summary>Published rules</summary>
              <ul>
                {Object.entries(rules).map(([k, v]) => (
                  <li key={k}>
                    {k.replace(/([A-Z])/g, " $1")}:{" "}
                    {Array.isArray(v) ? v.join(", ") : String(v)}
                  </li>
                ))}
              </ul>
              <p>Results remain in this tournament�s category.</p>
            </details>
          )}
          {managed.some((e) => e.id === selected.id) && (
            <>
              <form
                className="auth-fields"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = Object.fromEntries(new FormData(e.currentTarget));
                  void act("transition", {
                    id: selected.id,
                    version: selected.version,
                    ...f,
                  });
                }}
              >
                <label>
                  Tournament action
                  <select name="action" aria-label="Tournament action">
                    <option value="publish">Publish reviewed rules</option>
                    <option value="open">Open applications</option>
                    <option value="close">Close applications</option>
                    <option value="lock">Lock accepted participants</option>
                    <option value="cancel">Cancel tournament</option>
                    <option value="archive">
                      Archive completed tournament
                    </option>
                  </select>
                </label>
                {reason}
                <button className="button secondary" disabled={busy}>
                  Record action
                </button>
              </form>
              <details>
                <summary>Adjust registration</summary>
                <form
                  className="auth-fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void act("transition", {
                      id: selected.id,
                      version: selected.version,
                      action: "adjust",
                      capacity: Number(f.get("capacity")),
                      closesAt: new Date(
                        String(f.get("closesAt")),
                      ).toISOString(),
                      reason: f.get("reason"),
                    });
                  }}
                >
                  <label>
                    Participant capacity
                    <input
                      name="capacity"
                      type="number"
                      min={2}
                      max={4096}
                      required
                      defaultValue={selected.capacity}
                    />
                  </label>
                  <label>
                    Applications close
                    <input
                      name="closesAt"
                      type="datetime-local"
                      required
                      defaultValue={new Date(
                        +new Date(selected.registrationClosesAt) -
                          new Date().getTimezoneOffset() * 60000,
                      )
                        .toISOString()
                        .slice(0, 16)}
                    />
                  </label>
                  {reason}
                  <button className="button secondary" disabled={busy}>
                    Save registration changes
                  </button>
                </form>
              </details>
              <h3>Application review</h3>
              {queue.map((row) => (
                <article className="team-inbox-item" key={row.application.id}>
                  <strong>
                    {row.teamName} / {row.application.state}
                  </strong>
                  <form
                    className="auth-fields"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act("admission", {
                        id: selected.id,
                        applicationId: row.application.id,
                        ...Object.fromEntries(new FormData(e.currentTarget)),
                      });
                    }}
                  >
                    <label>
                      Admission decision
                      <select name="action">
                        <option value="accept">Accept</option>
                        <option value="reject">Reject</option>
                        <option value="waitlist">Waitlist</option>
                        <option value="offer">Offer next waiting place</option>
                        <option value="revoke">Revoke acceptance</option>
                      </select>
                    </label>
                    {reason}
                    <button className="button secondary" disabled={busy}>
                      Save decision
                    </button>
                  </form>
                </article>
              ))}
            </>
          )}
          <details>
            <summary>Apply with your team</summary>
            <form
              className="auth-fields"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void act("apply", {
                  id: selected.id,
                  teamId,
                  rosterUserIds: f.getAll("rosterUserIds"),
                });
              }}
            >
              <label>
                Team
                <select
                  required
                  aria-label="Team"
                  value={teamId}
                  onChange={async (e) => {
                    setTeam(e.target.value);
                    const d = await api<{ roster: typeof roster }>(
                      "teams",
                      `detail/${e.target.value}`,
                    );
                    setRoster(d.roster);
                  }}
                >
                  <option value="">Choose your team</option>
                  {teams
                    .filter((t) => t.gameId === selected.gameId)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </label>
              <fieldset>
                <legend>Competition roster</legend>
                {roster.map((m) => (
                  <label key={m.userId}>
                    <input
                      name="rosterUserIds"
                      value={m.userId}
                      type="checkbox"
                      defaultChecked
                    />
                    {m.name}
                  </label>
                ))}
              </fieldset>
              <button className="button" disabled={busy}>
                Submit application
              </button>
            </form>
          </details>
          {canLateOverride &&
            ["published", "registration_open", "registration_closed"].includes(
              selected.state,
            ) && (
              <LateEntryForm
                key={`late-${selected.id}`}
                gameId={selected.gameId}
                tournamentId={selected.id}
                onSaved={() => void select(selected)}
              />
            )}
          <h3>Your applications</h3>
          {!["registration_open", "registration_closed"].includes(
            selected.state,
          ) && (
            <p className="muted">
              After participant lock, ask the assigned host to review a
              withdrawal or forfeit.
            </p>
          )}
          {mine.map((row) => (
            <article key={row.application.id}>
              <p>
                {row.teamName} / {row.application.state}
              </p>
              <p>{row.application.decisionReason}</p>
              <button
                className="text-button"
                disabled={
                  busy ||
                  !["registration_open", "registration_closed"].includes(
                    selected.state,
                  ) ||
                  ["withdrawn", "rejected"].includes(row.application.state)
                }
                onClick={() =>
                  void act("admission", {
                    id: selected.id,
                    applicationId: row.application.id,
                    action: "withdraw",
                    reason: "Team owner withdrew the application",
                  })
                }
              >
                Withdraw application
              </button>
            </article>
          ))}
          {offers
            .filter((o) => o.state === "pending")
            .map((o) => (
              <article key={o.id}>
                <p>
                  Waiting-list offer expires{" "}
                  {new Date(o.expiresAt).toLocaleString()}
                </p>
                {["offer_accept", "offer_decline"].map((action) => (
                  <button
                    className="button secondary"
                    key={action}
                    onClick={() =>
                      void act("admission", {
                        id: selected.id,
                        offerId: o.id,
                        action,
                        reason: "Team owner responded to waiting-list offer",
                      })
                    }
                  >
                    {action === "offer_accept"
                      ? "Accept offered place"
                      : "Decline offered place"}
                  </button>
                ))}
              </article>
            ))}
        </section>
      )}
    </div>
  );
}
