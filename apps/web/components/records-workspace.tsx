"use client";
import { useEffect, useRef, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { VerifyStaff } from "./admin-controls";
type Work = {
  canIssue: boolean;
  canApproveIssuer: boolean;
  issuers: {
    id: string;
    name: string;
    category: string;
    types: string[];
    revokedAt: string | null;
  }[];
  awards: {
    id: string;
    type: string;
    teamId: string | null;
    userId: string | null;
    revokedAt: string | null;
    basis: { placement: number };
  }[];
  entries: { id: string; name: string }[];
  players: { id: string; name: string }[];
  types: string[];
};
export function RecordsWorkspace() {
  const [events, setEvents] = useState<{ id: string; name: string }[]>([]),
    [id, setId] = useState(""),
    [work, setWork] = useState<Work | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [recipientKind, setRecipientKind] = useState("team");
  const epoch = useRef(0);
  useEffect(() => {
    let active = true;
    api<{ items: typeof events }>("competitions", "list")
      .then((d) => {
        if (active) setEvents(d.items);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    const clear = () => {
      epoch.current++;
      setWork(null);
    };
    window.addEventListener("hiosis:session-expired", clear);
    return () => {
      active = false;
      clear();
      window.removeEventListener("hiosis:session-expired", clear);
    };
  }, []);
  async function load(value: string) {
    const stamp = ++epoch.current;
    setId(value);
    setWork(null);
    if (!value) return;
    try {
      const d = await api<Work>("records", `work/${value}`);
      if (stamp === epoch.current) {
        setWork(d);
        setError("");
      }
    } catch (e) {
      if (stamp === epoch.current) setError(message(e));
    }
  }
  async function command(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await api("records", "command", {
        tournamentId: id,
        action: f.get("action"),
        reason: f.get("reason"),
        ...(f.get("teamId")
          ? { teamId: f.get("teamId"), type: f.get("type") }
          : f.get("userId")
            ? { userId: f.get("userId"), type: f.get("type") }
            : {}),
      });
      setNotice(
        "Competitive record saved. On-chain publication remains deferred.",
      );
      await load(id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="records-workspace">
      <VerifyStaff onVerified={() => void load(id)} />
      <label className="result-reason">
        Tournament
        <select
          aria-label="Tournament"
          value={id}
          disabled={busy}
          onChange={(e) => void load(e.target.value)}
        >
          <option value="">Choose a tournament</option>
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {work && (
        <>
          <h2>Approved issuers</h2>
          {work.issuers.map((i) => (
            <p key={i.id}>
              {i.name} / {i.category}
              {i.revokedAt ? " / revoked" : ""}
            </p>
          ))}
          {work.canApproveIssuer && !work.issuers.some((i) => !i.revokedAt) && (
            <form className="auth-form" onSubmit={(e) => void command(e)}>
              <input name="action" value="approve_issuer" type="hidden" />
              <label>
                Approval reason
                <input name="reason" minLength={8} maxLength={500} required />
              </label>
              <p>
                The issuer and allowed award types follow the published
                tournament rules.
              </p>
              <button className="button" disabled={busy}>
                Approve tournament issuer
              </button>
            </form>
          )}
          {work.canIssue && (
            <details className="public-rule-disclosure">
              <summary>Issue a verified award</summary>
              <form className="auth-form" onSubmit={(e) => void command(e)}>
                <input type="hidden" name="action" value="issue" />
                <label>
                  Recipient
                  <select
                    aria-label="Recipient"
                    value={recipientKind}
                    onChange={(e) => setRecipientKind(e.target.value)}
                    disabled={busy}
                  >
                    <option value="team">Team</option>
                    <option value="player">Player</option>
                  </select>
                </label>
                {recipientKind === "team" ? (
                  <label>
                    Team
                    <select aria-label="Team" name="teamId" required>
                      <option value="">Choose a team</option>
                      {work.entries.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label>
                    Player
                    <select aria-label="Player" name="userId" required>
                      <option value="">Choose a verified participant</option>
                      {work.players.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Award
                  <select aria-label="Award" name="type" required>
                    {work.types.map((t) => (
                      <option key={t} value={t}>
                        {t.replaceAll("_", " ")}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Reason
                  <input name="reason" minLength={8} maxLength={500} required />
                </label>
                <p>
                  Only a current verified final can support an award.
                  Corrections revoke earlier awards while preserving their
                  history.
                </p>
                <button className="button" disabled={busy}>
                  Issue verified award
                </button>
              </form>
            </details>
          )}
          <h2>Achievement history</h2>
          {!work.awards.length && <p>No awards issued yet.</p>}
          {work.awards.map((a) => (
            <article className="inbox-item" key={a.id}>
              <div>
                <h3>
                  {a.type.replaceAll("_", " ")} ·
                  {work.entries.find((t) => t.id === a.teamId)?.name ??
                    work.players.find((p) => p.id === a.userId)?.name ??
                    (a.teamId ? "Team recipient" : "Player recipient")}
                </h3>
                <p>
                  Place {a.basis.placement}
                  {a.revokedAt ? " / revoked" : ""}
                </p>
                <p>On-chain publication: deferred</p>
              </div>
            </article>
          ))}
        </>
      )}
    </section>
  );
}
