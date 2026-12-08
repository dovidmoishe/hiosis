import { DiscoveryRefinements } from "@/components/discovery-refinements";
import Link from "next/link";
import { publicData, publicId } from "@/lib/public-server";
import type { Discovery } from "@/lib/public-types";
import { EventCard } from "@/components/public-competition-ui";
export const metadata = { title: "Discover tournaments" };
export default async function Tournaments({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const input = await searchParams;
  const params = new URLSearchParams();
  let invalid = false;
  for (const key of ["query", "gameId", "category", "status", "offset"]) {
    const value = input[key];
    if (value === undefined || value === "") continue;
    if (
      Array.isArray(value) ||
      (key === "query" && value.length > 80) ||
      (key === "gameId" && !publicId.test(value)) ||
      (key === "category" &&
        !["official", "community", "publisher"].includes(value)) ||
      (key === "status" &&
        !["all", "live", "upcoming", "completed", "cancelled"].includes(
          value,
        )) ||
      (key === "offset" && (!/^\d+$/.test(value) || Number(value) > 1000000))
    ) {
      invalid = true;
      continue;
    }
    params.set(key, value);
  }
  const data = invalid
    ? null
    : await publicData<Discovery>("tournaments", params);
  function page(offset: number) {
    const p = new URLSearchParams(params);
    if (offset) p.set("offset", String(offset));
    else p.delete("offset");
    return `/tournaments${p.size ? "?" + p.toString() : ""}`;
  }
  const filtered =
    invalid ||
    ["query", "gameId", "category"].some((key) => params.has(key)) ||
    (params.get("status") ?? "all") !== "all";
  return (
    <div className="public-workspace">
      <header className="public-hero">
        <h1>Tournaments</h1>
        <Link className="button secondary" href="/competitions">
          Organise an event
        </Link>
      </header>
      <form
        action="/tournaments"
        className="discovery-filters"
        role="search"
        aria-label="Find tournaments"
      >
        <label>
          Search
          <input
            name="query"
            type="search"
            defaultValue={params.get("query") ?? ""}
            maxLength={80}
            placeholder="Tournament or game"
          />
        </label>
        <DiscoveryRefinements
          applied={
            Number(params.has("gameId")) +
            Number(params.has("category")) +
            Number(params.has("status") && params.get("status") !== "all")
          }
        >
          <label>
            Game
            <select
              name="gameId"
              aria-label="Game"
              defaultValue={params.get("gameId") ?? ""}
            >
              <option value="">All games</option>
              {data?.games.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Organiser
            <select
              name="category"
              aria-label="Organiser category"
              defaultValue={params.get("category") ?? ""}
            >
              <option value="">All organisers</option>
              <option value="official">Official Immortalz</option>
              <option value="community">Community-organised</option>
              <option value="publisher">Game-organised</option>
            </select>
          </label>
          <label>
            Status
            <select
              name="status"
              aria-label="Tournament status"
              defaultValue={params.get("status") ?? "all"}
            >
              <option value="all">All tournaments</option>
              <option value="live">Live now</option>
              <option value="upcoming">Upcoming</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>
        </DiscoveryRefinements>
        <button className="button" type="submit">
          Find events
        </button>
      </form>
      <div className="public-section-heading">
        <h2>
          {params.get("status") === "live"
            ? "Live tournaments"
            : "The tournament circuit"}
        </h2>
        {filtered && <Link href="/tournaments">Clear filters</Link>}
      </div>
      {invalid ? (
        <div className="public-empty" role="alert">
          <h2>Check your filters.</h2>
          <p>Use a valid game, category and status to find tournaments.</p>
          <Link href="/tournaments">Reset filters</Link>
        </div>
      ) : !data?.items.length ? (
        <div className="public-empty">
          <h2>No tournaments found.</h2>
          <p>
            Try another search or check back when organisers publish their next
            event.
          </p>
          {filtered && <Link href="/tournaments">View all tournaments</Link>}
        </div>
      ) : (
        <div className="public-event-grid">
          {data.items.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </div>
      )}
      {data && (data.offset > 0 || data.hasMore) && (
        <nav className="public-pagination" aria-label="Tournament pages">
          {data.offset > 0 && (
            <Link
              className="button secondary"
              href={page(Math.max(0, data.offset - 12))}
            >
              Previous events
            </Link>
          )}
          {data.hasMore && (
            <Link className="button secondary" href={page(data.offset + 12)}>
              More events
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
