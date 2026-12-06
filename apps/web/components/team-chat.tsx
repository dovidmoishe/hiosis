"use client";
import { useEffect, useRef, useState } from "react";
import { competitionRequest as api, message } from "@/lib/competition-client";

type ChatPage = {
  items: { id: number; name: string; body: string | null; createdAt: string }[];
  more: boolean;
  owner: boolean;
};

export function TeamChat({
  teamId,
  name,
  title,
}: {
  teamId: string;
  name: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const [page, setPage] = useState<ChatPage | null>(null);
  const [cursors, setCursors] = useState<number[]>([]);
  const [revision, refresh] = useState(0);
  const [draft, setDraft] = useState("");
  const retry = useRef("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const acknowledged = useRef(0);
  const timeline = useRef<HTMLOListElement>(null);
  const before = cursors.at(-1);
  const newestId = page?.items.at(-1)?.id;
  useEffect(() => {
    if (!before && timeline.current)
      timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [newestId, before]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        if (open) {
          const data = await api<ChatPage>("teams", "chat/history", {
            teamId,
            before,
          });
          if (!active) return;
          setPage(data);
          const newest = data.items.at(-1);
          if (
            !before &&
            newest &&
            newest.id > acknowledged.current &&
            document.visibilityState === "visible"
          ) {
            await api("teams", "chat/action", {
              teamId,
              action: "read",
              messageId: newest.id,
            });
            if (active) {
              acknowledged.current = newest.id;
              setUnread(false);
            }
          }
        } else {
          const data = await api<{ unread: boolean }>("teams", "chat/unread", {
            teamId,
          });
          if (active) setUnread(data.unread);
        }
        if (active) setError("");
      } catch (e) {
        if (active) {
          setPage(null);
          setUnread(false);
          setError(message(e));
        }
      } finally {
        if (active) timer = setTimeout(poll, open ? 2500 : 10000);
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [teamId, open, before, revision]);
  async function action(kind: "send" | "hide" | "report", messageId?: number) {
    setBusy(true);
    setNotice("");
    try {
      if (kind === "send") {
        retry.current ||= crypto.randomUUID();
        await api("teams", "chat/send", {
          teamId,
          clientId: retry.current,
          body: draft,
        });
        retry.current = "";
        setDraft("");
        setCursors([]);
      } else {
        await api("teams", "chat/action", { teamId, action: kind, messageId });
        if (kind === "report") setNotice("Reported for staff review.");
      }
      refresh((r) => r + 1);
    } catch (e) {
      setNotice(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="team-chat">
      <button
        className="button secondary"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setPage(null);
          setCursors([]);
          setNotice("");
        }}
      >
        Team chat{unread ? " • Unread" : ""}
      </button>
      {open && (
        <div>
          <h3>
            {name} · {title}
          </h3>
          {error && <p role="alert">{error}</p>}
          {!page && !error && <p role="status">Loading chat…</p>}
          {page && (
            <>
              {page.more && (
                <button
                  className="text-button"
                  onClick={() => {
                    setCursors([...cursors, page.items[0].id]);
                    setPage(null);
                  }}
                >
                  Older messages
                </button>
              )}
              <ol ref={timeline} className="team-chat-messages">
                {page.items.map((m) => (
                  <li key={m.id}>
                    <strong>{m.name}</strong>{" "}
                    <time dateTime={m.createdAt}>
                      {new Date(m.createdAt).toLocaleString()}
                    </time>
                    <p>{m.body ?? "Message hidden by the team owner."}</p>
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => void action("report", m.id)}
                    >
                      Report
                    </button>
                    {m.body !== null && page.owner && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => void action("hide", m.id)}
                      >
                        Hide
                      </button>
                    )}
                  </li>
                ))}
              </ol>
              {!page.items.length && (
                <p>No messages yet. Start the conversation.</p>
              )}
              {before && (
                <button
                  className="text-button"
                  onClick={() => {
                    setCursors(cursors.slice(0, -1));
                    setPage(null);
                  }}
                >
                  Newer messages
                </button>
              )}
              <form
                className="auth-fields"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action("send");
                }}
              >
                <label>
                  Message your team
                  <textarea
                    maxLength={2000}
                    disabled={busy}
                    value={draft}
                    onChange={(e) => {
                      retry.current = "";
                      setDraft(e.target.value);
                    }}
                  />
                </label>
                <button className="button" disabled={busy || !draft.trim()}>
                  Send
                </button>
              </form>
            </>
          )}
          {notice && <p role="status">{notice}</p>}
        </div>
      )}
    </section>
  );
}
