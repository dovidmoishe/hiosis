"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { catalogueRequest, type Title } from "@/lib/catalogue-client";
import {
  competitionRequest as api,
  message,
  type Check,
  type Readiness,
} from "@/lib/competition-client";
import { Icon } from "./icons";
import { MAX_TIMER_MS } from "@/lib/timers";

type Policy = { id: string; revision: number; requirements: { mode: string } };
function PolicyPicker({
  gameId,
  value,
  onChange,
}: {
  gameId: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ items: Policy[] }>("eligibility", `policies?gameId=${gameId}`)
      .then((d) => {
        if (active) setPolicies(d.items);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [gameId]);
  return (
    <label className="auth-fields">
      Readiness policy
      <select
        aria-label="Readiness policy"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Latest title policy</option>
        {policies.map((p) => (
          <option key={p.id} value={p.id}>
            {p.requirements.mode} / revision {p.revision}
          </option>
        ))}
      </select>
      <span className="muted">
        Choose a preparation policy to see your route in. Each tournament uses
        the policy in its published rules.
      </span>
      {error && <span role="status">{error}</span>}
    </label>
  );
}
function useReadinessExpiry(data: Readiness | null, clear: () => void) {
  useEffect(() => {
    if (!data?.sessionExpiresAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const left = Date.parse(data.sessionExpiresAt!) - Date.now();
      if (left <= 0) clear();
      else timer = setTimeout(check, Math.min(left, MAX_TIMER_MS));
    };
    check();
    window.addEventListener("focus", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
    };
  }, [data, clear]);
}
export function ReadinessResult({ data }: { data: Readiness }) {
  const list = (checks: Check[]) => (
    <ul className="readiness-checks">
      {checks.map((c) => (
        <li key={c.key}>
          <div>
            <strong>{c.label}</strong>
            <span>{c.source}</span>
          </div>
          <span className={c.met ? "readiness-met" : "readiness-missing"}>
            {c.target === 0
              ? "Not required"
              : `${c.met ? "Complete" : "Remaining"} · ${c.current} of ${c.target}`}
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="admin-panel readiness-result">
      <div className="section-heading">
        <h2>{data.allowed ? "Ready for this policy." : "More to complete."}</h2>
        <span className="status-pill">
          {data.evaluation.mode} / v{data.evaluation.policyRevision}
        </span>
      </div>
      {list(data.evaluation.checks)}
      {data.evaluation.members.map((m) => (
        <details key={m.userId}>
          <summary>
            {m.name} / {m.eligible ? "eligible" : "requirements remaining"} /{" "}
            {m.active ? "active" : "recent participation needed"}
          </summary>
          {list(m.checks)}
        </details>
      ))}
      {data.holds.map((h) => (
        <p className="auth-notice" key={h.id}>
          {h.tournamentName ?? "Competition"} / {h.reason}
        </p>
      ))}
      <p className="muted">
        Evaluated {new Date(data.evaluation.evaluatedAt).toLocaleString()}.
        Eligibility does not reserve a tournament slot.
      </p>
    </section>
  );
}
export function TeamReadiness({
  teamId,
  gameId,
}: {
  teamId: string;
  gameId: string;
}) {
  const [policyId, setPolicyId] = useState("");
  const [data, setData] = useState<Readiness | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useReadinessExpiry(data, () => {
    setData(null);
    setError("Sign in again to check readiness.");
  });
  useEffect(() => {
    let active = true;
    const clear = () => setData(null);
    window.addEventListener("hiosis:session-expired", clear);
    api<Readiness>("eligibility", "preview", {
      gameId,
      teamId,
      ...(policyId ? { policyId } : {}),
    })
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
      window.removeEventListener("hiosis:session-expired", clear);
    };
  }, [teamId, gameId, policyId]);
  return (
    <div className="readiness-inline">
      <PolicyPicker
        gameId={gameId}
        value={policyId}
        onChange={(id) => {
          setPolicyId(id);
          setData(null);
        }}
      />
      {error && <p role="status">{error}</p>}
      {data && <ReadinessResult data={data} />}
      <button
        className="button secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setData(
              await api<Readiness>("eligibility", "evaluate", {
                gameId,
                teamId,
                ...(policyId ? { policyId } : {}),
              }),
            );
            setError("");
          } catch (e) {
            setError(message(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Record readiness check
        <Icon name="refresh" />
      </button>
    </div>
  );
}
export function PlayerReadiness() {
  const [titles, setTitles] = useState<Title[] | null>(null);
  const [gameId, setGameId] = useState("");
  const [policyId, setPolicyId] = useState("");
  const [data, setData] = useState<Readiness | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useReadinessExpiry(data, () => {
    setData(null);
    setError("Sign in again to check readiness.");
  });
  useEffect(() => {
    let active = true;
    const clear = () => setData(null);
    window.addEventListener("hiosis:session-expired", clear);
    catalogueRequest<{ items: Title[] }>("titles")
      .then((d) => {
        if (active) setTitles(d.items);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
      window.removeEventListener("hiosis:session-expired", clear);
    };
  }, []);
  return (
    <div className="catalogue-workspace readiness-workspace">
      {error && (
        <p className="auth-error" role="alert">
          {error} <Link href="/sign-in">Sign in</Link>
        </p>
      )}
      <form
        className="auth-fields"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            setData(
              await api<Readiness>("eligibility", "evaluate", {
                gameId,
                ...(policyId ? { policyId } : {}),
              }),
            );
            setError("");
          } catch (e) {
            setError(message(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="readiness-field">
          Game title
          <select
            aria-label="Readiness title"
            value={gameId}
            onChange={(e) => {
              setGameId(e.target.value);
              setPolicyId("");
              setData(null);
            }}
            disabled={busy || !titles?.length}
            required
          >
            <option value="">{titles === null ? (error ? "Titles unavailable" : "Loading titles…") : titles.length ? "Choose a title" : "No published titles yet"}</option>
            {titles?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        {gameId && (
          <PolicyPicker
            key={gameId}
            gameId={gameId}
            value={policyId}
            onChange={(id) => {
              setPolicyId(id);
              setData(null);
            }}
          />
        )}
        <div className="readiness-actions">
          <button className="button" disabled={busy || !gameId}>
            {busy ? "Checking…" : "Check my readiness"}
          </button>
          <Link href="/teams">Check team readiness</Link>
        </div>
      </form>
      {data && <ReadinessResult data={data} />}
    </div>
  );
}
