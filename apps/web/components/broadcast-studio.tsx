"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Room, RoomEvent, Track } from "livekit-client";
import { competitionRequest as api, message } from "@/lib/competition-client";
import { MatchPicker } from "./match-picker";
import { VerifyStaff } from "./admin-controls";
import { Icon } from "./icons";
type Status = {
  configured: boolean;
  sessionId: string | null;
  state: string;
  version: number | null;
};
type Lease = { sessionId: string; version: number; state: string };
export function BroadcastStudio() {
  const [matchId, setMatch] = useState(""),
    [status, setStatus] = useState<Status | null>(null),
    [capture, setCapture] = useState<MediaStream | null>(null),
    [audio, setAudio] = useState(false),
    [approved, setApproved] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [health, setHealth] = useState("offline");
  const preview = useRef<HTMLVideoElement>(null),
    room = useRef<Room | null>(null),
    lease = useRef<Lease | null>(null),
    stream = useRef<MediaStream | null>(null),
    generation = useRef(0),
    stopRef = useRef<(remote?: boolean) => Promise<void>>(async () => {});
  async function stop(remote = true) {
    generation.current++;
    const current = lease.current;
    lease.current = null;
    const liveRoom = room.current;
    room.current = null;
    if (liveRoom) {
      liveRoom.removeAllListeners();
      void liveRoom.disconnect();
    }
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setCapture(null);
    setApproved(false);
    setHealth("offline");
    if (remote && current) {
      try {
        await api("broadcast", "command", {
          sessionId: current.sessionId,
          version: current.version,
          action: "end",
          reason: "Broadcaster stopped the approved screen feed",
        });
      } catch {
        /* Expired authority is also retired by the worker. */
      }
    }
  }
  stopRef.current = stop;
  useEffect(() => {
    const clear = () => {
      void stopRef.current();
      setError("Sign in and verify staff access before broadcasting again.");
    };
    window.addEventListener("hiosis:session-expired", clear);
    return () => {
      window.removeEventListener("hiosis:session-expired", clear);
      void stopRef.current();
    };
  }, []);
  useEffect(() => {
    if (preview.current) preview.current.srcObject = capture;
  }, [capture]);
  useEffect(() => {
    if (!matchId) return;
    let alive = true;
    const poll = async () => {
      try {
        const s = await api<Status>("broadcast", `status/${matchId}`);
        if (!alive) return;
        setStatus(s);
        if (lease.current) {
          if (
            s.sessionId !== lease.current.sessionId ||
            !["ready", "live", "interrupted"].includes(s.state)
          ) {
            void stopRef.current(false);
            return;
          }
          lease.current = {
            sessionId: s.sessionId,
            version: s.version!,
            state: s.state,
          };
          setHealth(s.state);
        }
      } catch (e) {
        if (alive) {
          setError(message(e));
          if (lease.current) void stopRef.current();
        }
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [matchId]);
  useEffect(() => {
    const timer = setInterval(() => {
      const l = lease.current;
      if (!l) return;
      void api<Lease>("broadcast", "command", {
        sessionId: l.sessionId,
        version: l.version,
        action: "heartbeat",
        reason: "Active broadcaster screen capture heartbeat",
      })
        .then((s) => {
          if (lease.current?.sessionId === l.sessionId)
            lease.current = { ...l, ...s };
        })
        .catch((e) => {
          setError(message(e));
          void stopRef.current();
        });
    }, 15000);
    return () => clearInterval(timer);
  }, []);
  async function choose() {
    setBusy(true);
    setError("");
    const stamp = ++generation.current;
    try {
      if (!navigator.mediaDevices?.getDisplayMedia)
        throw new Error("Use desktop Chrome or Edge over HTTPS or localhost.");
      const feed = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "window", frameRate: 30 },
        audio,
      });
      if (stamp !== generation.current) {
        feed.getTracks().forEach((t) => t.stop());
        return;
      }
      if (
        feed.getVideoTracks()[0]?.getSettings().displaySurface === "monitor"
      ) {
        feed.getTracks().forEach((t) => t.stop());
        throw new Error(
          "Choose the game window or a browser tab, then check the preview.",
        );
      }
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = feed;
      feed.getVideoTracks()[0].addEventListener(
        "ended",
        () => {
          void stopRef.current();
        },
        { once: true },
      );
      setCapture(feed);
      setApproved(false);
      setHealth("preview");
    } catch (e) {
      setError(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "Screen sharing was cancelled. Choose a window when ready."
          : message(e),
      );
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    if (!matchId || !stream.current || !approved) return;
    setBusy(true);
    setError("");
    const stamp = ++generation.current;
    try {
      const l = await api<Lease>("broadcast", "begin", {
        matchId,
        reason: "Staff approved the preview for public broadcast",
      });
      if (stamp !== generation.current) {
        await api("broadcast", "command", {
          sessionId: l.sessionId,
          version: l.version,
          action: "end",
          reason: "Capture cancelled before provider connection",
        });
        return;
      }
      lease.current = l;
      const c = await api<{ url: string; token: string }>(
        "broadcast",
        "credentials",
        { sessionId: l.sessionId },
      );
      if (stamp !== generation.current) return;
      const r = new Room({ adaptiveStream: true, dynacast: true });
      room.current = r;
      r.on(RoomEvent.Reconnecting, () => setHealth("reconnecting"));
      r.on(RoomEvent.Reconnected, () => setHealth("connected; confirm live"));
      r.on(RoomEvent.Disconnected, () => {
        if (room.current === r) {
          setError("Broadcast connection ended. Choose a new feed to restart.");
          void stopRef.current();
        }
      });
      await r.connect(c.url, c.token);
      if (stamp !== generation.current) {
        void r.disconnect();
        return;
      }
      for (const track of stream.current?.getTracks() ?? [])
        await r.localParticipant.publishTrack(track, {
          source:
            track.kind === "video"
              ? Track.Source.ScreenShare
              : Track.Source.ScreenShareAudio,
          name: track.kind === "video" ? "Approved match feed" : "Match audio",
        });
      await confirmLive();
    } catch (e) {
      setError(message(e));
      await stop();
    } finally {
      setBusy(false);
    }
  }
  async function confirmLive() {
    const l = lease.current;
    if (!l) return;
    try {
      const s = await api<Lease>("broadcast", "command", {
        sessionId: l.sessionId,
        version: l.version,
        action: "live",
        reason: "Broadcaster confirms the approved screen feed is ready",
      });
      if (lease.current?.sessionId === l.sessionId)
        lease.current = { ...l, ...s };
      setError("");
      setHealth(s.state);
    } catch (e) {
      setError(message(e));
      setHealth("connected; confirm live");
    }
  }
  async function takedown(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!status?.sessionId || !status.version) return;
    setBusy(true);
    try {
      await api("broadcast", "command", {
        sessionId: status.sessionId,
        version: status.version,
        action: "takedown",
        reason: new FormData(e.currentTarget).get("reason"),
      });
      await stop(false);
      setStatus({ ...status, state: "cancelled" });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="broadcast-layout">
      <section className="panel">
        <div className="workspace-heading">
          <h2>Broadcast desk</h2>
          <VerifyStaff />
        </div>
        <MatchPicker
          onSelect={(id) => {
            void stop();
            setMatch(id);
            setStatus(null);
          }}
        />
        {error && (
          <p role="alert" className="auth-error">
            {error}
          </p>
        )}
        {status && !status.configured && (
          <p id="broadcast-configuration" role="status">Broadcast service is awaiting configuration.</p>
        )}
        <p className="stream-status" role="status">
          <span />
          {health === "preview" ? "Private preview" : health.replaceAll("_", " ")}
        </p>
        <video
          className="broadcast-preview"
          ref={preview}
          muted
          autoPlay
          playsInline
          aria-label="Local capture preview"
        />
        <label className="capture-choice">
          <input
            type="checkbox"
            checked={audio}
            disabled={!!capture || busy}
            onChange={(e) => setAudio(e.target.checked)}
          />{" "}
          Request shared-window audio
        </label>
        <p className="muted">
          Choose the game window or tab. Hide notifications, private chats and
          room codes. Check the picture and available audio before publishing.
        </p>
        <button
          className="button secondary"
          disabled={!matchId || busy || !!lease.current}
          onClick={() => void choose()}
        >
          Choose screen
          <Icon name="arena" />
        </button>
        {capture && (
          <>
            <label className="capture-choice">
              <input
                type="checkbox"
                checked={approved}
                onChange={(e) => setApproved(e.target.checked)}
              />{" "}
              This preview is approved for public viewing.
            </label>
            <p className="muted">
              {capture.getAudioTracks().length
                ? "Shared audio is available."
                : "Video only. This source did not provide shared audio."}
            </p>
            <div className="button-row">
              <button
                className="button"
                disabled={
                  busy || !approved || !!lease.current || !status?.configured
                }
                aria-describedby={status && !status.configured ? "broadcast-configuration" : undefined}
                onClick={() => void publish()}
              >
                Go live
              </button>
              {lease.current && (
                <button
                  className="button secondary"
                  onClick={() => void confirmLive()}
                >
                  Confirm live
                </button>
              )}
              <button className="button secondary" onClick={() => void stop()}>
                Stop sharing
              </button>
            </div>
          </>
        )}
        {matchId && (
          <Link
            className="text-link"
            href={`/broadcast/watch/${matchId}`}
            target="_blank"
            rel="noreferrer"
          >
            Open public playback
          </Link>
        )}
        <p className="muted">
          No recording. No enforced delay. Keep staff verification current.
        </p>
      </section>
      <section className="panel">
        <h2>Stream safety</h2>
        <p className="muted">
          Stream status is independent of match play and official scores. Ending
          this feed does not end the match.
        </p>
        {status && <p>Provider state: {status.state.replaceAll("_", " ")}</p>}
        {status?.sessionId &&
          ["ready", "live", "interrupted"].includes(status.state) && (
            <form className="auth-form" onSubmit={(e) => void takedown(e)}>
              <label>
                Emergency takedown reason
                <textarea
                  name="reason"
                  minLength={8}
                  maxLength={500}
                  required
                />
              </label>
              <button className="button" disabled={busy}>
                Take down feed
              </button>
              <p className="muted">
                Requires current tournament management access. The worker
                retries provider shutdown.
              </p>
            </form>
          )}
      </section>
    </div>
  );
}
