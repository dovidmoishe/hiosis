"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Room, RoomEvent, Track } from "livekit-client";
import { competitionRequest as api, message } from "@/lib/competition-client";
import type { StreamStatus } from "@/lib/public-types";
const presentation: Record<string, { title: string; body: string }> = {
  ready: {
    title: "Getting ready.",
    body: "The broadcast will begin here.",
  },
  live: {
    title: "Live now.",
    body: "Playback starts muted. Use the player controls for audio and fullscreen.",
  },
  interrupted: {
    title: "Broadcast interrupted.",
    body: "The broadcaster is reconnecting.",
  },
  ended: {
    title: "Broadcast finished.",
    body: "The live feed has ended. Check the match status and results below.",
  },
  cancelled: {
    title: "Broadcast cancelled.",
    body: "There is no live feed for this cancelled match. Its published history remains available.",
  },
  unavailable: {
    title: "Not live yet.",
    body: "This channel opens when the broadcaster goes live.",
  },
};
function subscribeFullscreen(update: () => void) {
  document.addEventListener("fullscreenchange", update);
  return () => document.removeEventListener("fullscreenchange", update);
}
export function BroadcastPlayer({
  matchId,
  initialStatus,
  matchState,
}: {
  matchId: string;
  initialStatus?: StreamStatus;
  matchState?: string;
}) {
  const [status, setStatus] = useState<StreamStatus | null>(
      initialStatus ?? null,
    ),
    [error, setError] = useState(""),
    [connected, setConnected] = useState(false),
    [busy, setBusy] = useState(false),
    [health, setHealth] = useState("");
  const theater = useRef<HTMLElement>(null);
  const fullscreenState = useSyncExternalStore(
    subscribeFullscreen,
    () =>
      document.fullscreenElement
        ? "active"
        : document.fullscreenEnabled
          ? "available"
          : "unsupported",
    () => "unsupported",
  );
  const fullscreen = fullscreenState === "active";
  const canExpand = fullscreenState !== "unsupported";
  const video = useRef<HTMLVideoElement>(null),
    room = useRef<Room | null>(null),
    joined = useRef<string | null>(null),
    generation = useRef(0),
    pollError = useRef("");
  function disconnect() {
    generation.current++;
    const r = room.current;
    room.current = null;
    joined.current = null;
    if (r) {
      r.removeAllListeners();
      void r.disconnect();
    }
    if (video.current) video.current.srcObject = null;
    setConnected(false);
    setBusy(false);
    setHealth("");
  }
  useEffect(() => {
    let alive = true,
      pending = false;
    const poll = async () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const s = await api<StreamStatus>("broadcast", `status/${matchId}`);
        if (!alive) return;
        setStatus(s);
        setError((current) => (current === pollError.current ? "" : current));
        pollError.current = "";
        if (
          joined.current &&
          (s.sessionId !== joined.current || s.state !== "live")
        )
          disconnect();
      } catch (e) {
        if (alive) {
          disconnect();
          setStatus(null);
          pollError.current = message(e);
          setError(pollError.current);
        }
      } finally {
        pending = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    const focus = () => void poll();
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
      disconnect();
    };
  }, [matchId]);
  async function watch() {
    if (status?.state !== "live" || !status.sessionId) return;
    disconnect();
    setBusy(true);
    setError("");
    const stamp = generation.current;
    joined.current = status.sessionId;
    try {
      const c = await api<{ url: string; token: string; sessionId: string }>(
        "broadcast",
        "playback",
        { matchId },
      );
      if (stamp !== generation.current) return;
      if (c.sessionId !== joined.current)
        throw new Error("The feed changed. Rejoin the current broadcast.");
      const r = new Room({ adaptiveStream: true });
      room.current = r;
      const media = new MediaStream();
      r.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
        if (
          room.current !== r ||
          participant.identity !== "publisher" ||
          ![Track.Source.ScreenShare, Track.Source.ScreenShareAudio].includes(
            publication.source,
          )
        )
          return;
        media.addTrack(track.mediaStreamTrack);
        if (video.current) {
          video.current.srcObject = media;
          void video.current
            .play()
            .catch(() => setHealth("Press play to start the feed"));
        }
      });
      r.on(RoomEvent.TrackUnsubscribed, (track) =>
        media.removeTrack(track.mediaStreamTrack),
      );
      r.on(RoomEvent.Reconnecting, () =>
        setHealth("Reconnecting to the feed..."),
      );
      r.on(RoomEvent.Reconnected, () =>
        setHealth("Live / unmute for shared audio"),
      );
      r.on(RoomEvent.Disconnected, () => {
        if (room.current === r) {
          disconnect();
          setError("Connection ended. Rejoin when the feed is live.");
        }
      });
      await r.connect(c.url, c.token);
      if (stamp !== generation.current) {
        void r.disconnect();
        return;
      }
      setConnected(true);
      setHealth("Live / unmute for shared audio");
    } catch (e) {
      if (stamp === generation.current) {
        disconnect();
        setError(message(e));
      }
    } finally {
      if (stamp === generation.current) setBusy(false);
    }
  }
  const copy =
    matchState === "completed" &&
    ["unavailable", "ready"].includes(status?.state ?? "unavailable")
      ? {
          title: "Match finished.",
          body: "No live feed is available. Check the verified result below.",
        }
      : status
        ? (presentation[status.state] ?? presentation.unavailable)
        : {
            title: "Checking the feed.",
            body: "Looking for the current spectator broadcast.",
          };
  return (
    <section
      ref={theater}
      className="public-player theater-player"
      aria-label="Match broadcast"
      aria-busy={busy}
    >
      <div className="public-video-surface" data-playing={connected}>
        <video
          ref={video}
          className="broadcast-preview"
          controls
          autoPlay
          muted
          playsInline
          hidden={!connected}
          aria-label="Public match broadcast"
        />
        {!connected && (
          <div className="public-video-placeholder">
            <span className="eyebrow">HIOSIS BROADCAST</span>
            <h2>{copy.title}</h2>
            {status?.state === "live" && (
              <button
                className="button"
                onClick={() => void watch()}
                disabled={busy}
              >
                {busy ? "Joining..." : "Watch live"}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="public-player-caption">
        <p role="status">
          {status?.state === "live" && health ? health : copy.body}
        </p>
        <div className="watch-controls">
          {canExpand && (
            <button
              type="button"
              aria-pressed={fullscreen}
              onClick={async () => {
                try {
                  if (fullscreen) await document.exitFullscreen();
                  else await theater.current?.requestFullscreen();
                } catch {
                  setError("Fullscreen is unavailable in this browser.");
                }
              }}
            >
              {fullscreen ? "Exit fullscreen" : "Fullscreen"}
            </button>
          )}
          {connected && (
            <button className="text-button" onClick={disconnect}>
              Leave feed
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="auth-error">
          {error}
        </p>
      )}
    </section>
  );
}
