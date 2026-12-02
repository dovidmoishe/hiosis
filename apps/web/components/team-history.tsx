"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
type History = {
  team: { name: string; state: string };
  seasons: {
    tournamentId: string;
    name: string;
    category: string;
    final: boolean;
    position: number;
    points: string;
    played: number;
  }[];
  rosters: {
    id: string;
    tournamentId: string;
    revision: number;
    userId: string;
    name: string;
    substitute: boolean;
  }[];
  awards: {
    id: string;
    type: string;
    issuer: string;
    revokedAt: string | null;
  }[];
};
export function TeamHistory({ id }: { id: string }) {
  const [data, setData] = useState<History | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<History>("lifecycle", `history/${id}`)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <section className="public-detail-section">
      <h2>Competitive history</h2>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <p>Registry: {data.team.state.replaceAll("_", " ")}</p>
          {!data.seasons.length && (
            <p>Verified tournament placements will appear here.</p>
          )}
          <div
            className="public-table-scroll"
            role="region"
            aria-label="Historical placements"
            tabIndex={0}
          >
            <table className="public-table">
              <caption className="sr-only">
                Verified historical tournament placements
              </caption>
              <thead>
                <tr>
                  <th>Tournament</th>
                  <th>Category</th>
                  <th>Position</th>
                  <th>Played</th>
                  <th>Points</th>
                </tr>
              </thead>
              <tbody>
                {data.seasons.map((row) => (
                  <tr key={row.tournamentId}>
                    <th scope="row">
                      <Link href={`/tournaments/${row.tournamentId}`}>
                        {row.name}
                      </Link>
                      {row.final ? " / final" : ""}
                    </th>
                    <td>{row.category}</td>
                    <td>{row.position}</td>
                    <td>{row.played}</td>
                    <td>{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details className="public-rule-disclosure">
            <summary>Competition roster history</summary>
            {!data.rosters.length && <p>No locked competition rosters yet.</p>}
            {[...new Set(data.rosters.map((r) => r.id))].map((roster) => (
              <div key={roster}>
                <h3>
                  <Link
                    href={`/tournaments/${data.rosters.find((r) => r.id === roster)!.tournamentId}`}
                  >
                    Roster revision{" "}
                    {data.rosters.find((r) => r.id === roster)!.revision}
                  </Link>
                </h3>
                <ul>
                  {data.rosters
                    .filter((r) => r.id === roster)
                    .map((r, index) => (
                      <li key={`${r.userId}:${index}`}>
                        {r.name}
                        {r.substitute ? " / substitute" : ""}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </details>
          <h3>Achievements</h3>
          {!data.awards.length && <p>No verified awards yet.</p>}
          {data.awards.map((a) => (
            <p key={a.id}>
              {a.type.replaceAll("_", " ")} / {a.issuer}
              {a.revokedAt ? " / revoked" : ""}
            </p>
          ))}
        </>
      )}
    </section>
  );
}
export function RegistryControls({
  id,
  onChanged,
}: {
  id: string;
  onChanged: () => void;
}) {
  const [data, setData] = useState<{
      cases: {
        id: string;
        state: string;
        responseDeadline: string;
        resolvedAt: string | null;
      }[];
    } | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const generation = useRef(0);
  async function load() {
    const stamp = ++generation.current;
    try {
      const d = await api<NonNullable<typeof data>>("lifecycle", `team/${id}`);
      if (stamp === generation.current) setData(d);
    } catch {
      if (stamp === generation.current) setData(null);
    }
  }
  useEffect(() => {
    let active = true;
    const stamp = ++generation.current;
    api<NonNullable<typeof data>>("lifecycle", `team/${id}`)
      .then((d) => {
        if (active && stamp === generation.current) setData(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [id]);
  async function act(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await api("lifecycle", "command", {
        teamId: id,
        action: f.get("action"),
        reason: f.get("reason"),
      });
      setError("");
      await load();
      onChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (!data?.cases.length) return null;
  return (
    <details className="public-rule-disclosure">
      <summary>Active registry status</summary>
      {data.cases.map((c) => (
        <p key={c.id}>
          {c.state.replaceAll("_", " ")}
          {!c.resolvedAt
            ? ` / respond by ${new Date(c.responseDeadline).toLocaleString()}`
            : ""}
        </p>
      ))}
      {error && <p role="alert">{error}</p>}
      <form className="auth-form" onSubmit={(e) => void act(e)}>
        <label>
          Action
          <select name="action">
            <option value="respond">Respond to inactivity warning</option>
            <option value="reactivate">Request reactivation</option>
          </select>
        </label>
        <label>
          Response
          <input name="reason" minLength={8} maxLength={500} required />
        </label>
        <button className="button" disabled={busy}>
          Update registry status
        </button>
      </form>
    </details>
  );
}
