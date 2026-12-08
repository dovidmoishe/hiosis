"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { PublicTime } from "./public-time";
type Inbox = {
  items: {
    id: string;
    type: string;
    essential: boolean;
    readAt: string | null;
    createdAt: string;
    teamId: string | null;
    tournamentId: string | null;
    payload: { matchId?: string };
  }[];
  hasMore: boolean;
  offset: number;
  emailConfigured: boolean;
  preferences: { channel: string; type: string; enabled: boolean }[];
  deliveries: {
    notificationId: string;
    state: string;
    attempts: number;
    lastErrorCode: string | null;
  }[];
};
export function NotificationInbox() {
  const epoch = useRef(0);
  const [data, setData] = useState<Inbox | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function load(offset = 0) {
    const stamp = ++epoch.current;
    try {
      const inbox = await api<Inbox>("notifications", `inbox?offset=${offset}`);
      if (stamp !== epoch.current) return;
      setData(inbox);
      setError("");
    } catch (e) {
      if (stamp !== epoch.current) return;
      setData(null);
      setError(message(e));
    }
  }
  useEffect(() => {
    const stamp = ++epoch.current;
    let active = true;
    api<Inbox>("notifications", "inbox")
      .then((inbox) => {
        if (active && stamp === epoch.current) setData(inbox);
      })
      .catch((e) => {
        if (active && stamp === epoch.current) setError(message(e));
      });
    const clear = () => {
      epoch.current++;
      setData(null);
    };
    window.addEventListener("hiosis:session-expired", clear);
    return () => {
      active = false;
      window.removeEventListener("hiosis:session-expired", clear);
    };
  }, []);
  async function act(body: unknown) {
    setBusy(true);
    try {
      await api("notifications", "command", body);
      await load(data?.offset);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="notification-inbox">
      <div className="workspace-heading">
        <h2>Competition updates</h2>
        <button
          className="text-button"
          disabled={busy}
          onClick={() => void load(data?.offset)}
        >
          Refresh inbox
        </button>
      </div>
      {error && (
        <p role="alert">
          {error} <Link href="/sign-in">Sign in</Link>
        </p>
      )}
      {data && (
        <>
          <details className="public-rule-disclosure">
            <summary>Notification preferences</summary>
            <p>
              Essential competition updates always remain in your inbox.
              Essential email notices also stay enabled.
            </p>
            <label>
              <input
                type="checkbox"
                checked={
                  !data.preferences.some(
                    (p) =>
                      p.channel === "email" && p.type === "*" && !p.enabled,
                  )
                }
                disabled={busy}
                onChange={(e) =>
                  void act({
                    action: "preference",
                    channel: "email",
                    type: "*",
                    enabled: e.target.checked,
                  })
                }
              />{" "}
              Email other updates
            </label>
            {!data.emailConfigured && (
              <p>
                Email delivery is awaiting service configuration. Your inbox
                remains available.
              </p>
            )}
          </details>
          {!data.items.length && <p>No updates yet.</p>}
          {data.items.map((n) => {
            const delivery = data.deliveries.find(
              (d) => d.notificationId === n.id,
            );
            const target = n.payload.matchId
              ? `/matches/${n.payload.matchId}`
              : n.teamId
                ? `/teams/${n.teamId}`
                : n.tournamentId
                  ? `/tournaments/${n.tournamentId}`
                  : null;
            return (
              <article
                className={`inbox-item ${n.readAt ? "is-read" : ""}`}
                key={n.id}
              >
                <div>
                  <h3>{n.type.replaceAll(/[._:-]/g, " ")}</h3>
                  <p>
                    <PublicTime value={n.createdAt} />
                    {n.essential ? " / essential" : ""}
                  </p>
                  {target && <Link href={target} aria-label={`View update: ${n.type.replaceAll(/[._:-]/g, " ")} on ${new Date(n.createdAt).toLocaleString()}`}>View update</Link>}
                  {delivery && (
                    <p className="muted">
                      Email: {delivery.state}
                      {delivery.lastErrorCode === "MAIL_NOT_CONFIGURED"
                        ? " / awaiting configuration"
                        : ""}
                    </p>
                  )}
                </div>
                <div className="button-row">
                  {!n.readAt && (
                    <button
                      className="button secondary"
                      disabled={busy}
                      onClick={() => void act({ action: "read", id: n.id })}
                    >
                      Mark read
                    </button>
                  )}
                  {delivery &&
                    ["failed", "cancelled"].includes(delivery.state) &&
                    data.emailConfigured && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => void act({ action: "retry", id: n.id })}
                      >
                        Retry email
                      </button>
                    )}
                </div>
              </article>
            );
          })}
          <div className="button-row">
            {data.offset > 0 && (
              <button
                className="button secondary"
                onClick={() => void load(Math.max(0, data.offset - 30))}
              >
                Previous updates
              </button>
            )}
            {data.hasMore && (
              <button
                className="button secondary"
                onClick={() => void load(data.offset + 30)}
              >
                More updates
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
