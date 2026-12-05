import Link from "next/link";
import { publicData } from "@/lib/public-server";
import type { Discovery } from "@/lib/public-types";
import { EventCard } from "@/components/public-competition-ui";
export const dynamic = "force-dynamic";
export default async function Home() {
  const events = await publicData<Discovery>("tournaments").catch(() => null);
  const available = events !== null;
  return (
    <>
      <section className="arena-poster">
        <div className="cherry-folds" aria-hidden="true"><i /><i /><i /><i /></div>
        <div className="poster-copy">
          <h1>Arena</h1>
          <div className="poster-actions">
            <Link className="button" href="/tournaments">Find tournaments</Link>
            <Link className="poster-signup" href="/sign-up">Join Hiosis</Link>
          </div>
        </div>
      </section>
      <section className="content-section">
        <div className="section-heading"><h2>Tournaments</h2></div>
        {events?.items.length ? (
          <>
            <div className="public-event-grid">
              {events.items.slice(0, 3).map((event) => (
                <EventCard key={event.id} event={event} />
              ))}
            </div>
            <Link className="public-back-link" href="/tournaments">
              Explore all tournaments
            </Link>
          </>
        ) : (
          <p className="arena-empty">
            {available ? "No tournaments yet." : "Updates temporarily unavailable"}
          </p>
        )}
        <div className="quick-links">
          <Link href="/teams">Build your team</Link>
          <Link href="/competitions">Host a tournament</Link>
        </div>
      </section>
    </>
  );
}
