import Image from "next/image";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { SolanaBadge } from "@/components/brand";
import { publicData } from "@/lib/public-server";
import type { Discovery } from "@/lib/public-types";
import { EventCard } from "@/components/public-competition-ui";

export const dynamic = "force-dynamic";
export default async function Home() {
  const events = await publicData<Discovery>("tournaments").catch(() => null);
  const available = events !== null;
  return (
    <>
      <section className="hero">
        <div className="hero-grid" aria-hidden="true" />
        <div className="hero-copy">
          <span className="eyebrow hero-label">
            <span />
            THE HIOSIS ARENA
          </span>
          <h1>
            <small>BRIDGING</small>WEB2 GAMERS<small>INTO</small>
            <span>
              WEB3 GAMING<span className="hero-period">.</span>
            </span>
          </h1>
          <p>
            Same games. <strong>Bigger</strong> possibilities.
          </p>
          <div className="hero-actions">
            <Link className="button" href="/sign-up">
              Step into Web3 <Icon name="arrow" />
            </Link>
            <Link className="hero-browse" href="/tournaments">
              Find tournaments <Icon name="arrow" size={16} />
            </Link>
          </div>
        </div>
        <div className="hero-character" aria-hidden="true">
          <Image
            src="/images/arena-operator.png"
            alt=""
            width={1024}
            height={1536}
            sizes="(max-width: 680px) 80vw, (max-width: 1100px) 55vw, 520px"
            preload
          />
        </div>
        <div className="hero-network">
          <span>BUILT ON</span>
          <SolanaBadge />
        </div>
        <div className="hero-coordinate" aria-hidden="true">
          HIOSIS // THE NEXT LEVEL
        </div>
      </section>
      <section className="arena-strip" aria-label="Platform features">
        <span>
          <Icon name="team" size={17} />
          BUILD YOUR SQUAD
        </span>
        <span>
          <Icon name="tournament" size={17} />
          ENTER THE ARENA
        </span>
        <span>
          <Icon name="passkey" size={17} />
          OWN YOUR IDENTITY
        </span>
      </section>
      <section className="content-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">THE COMPETITIVE DESK</span>
            <h2>Pick your next battle.</h2>
          </div>
          <span className="availability">
            <span
              className={`status-dot${available ? "" : " offline"}`}
              aria-hidden="true"
            />
            {available ? "Desk online" : "Updates temporarily unavailable"}
          </span>
        </div>
        {events?.items.length ? (
          <>
            <div className="public-event-grid">
              {events.items.slice(0, 3).map((event) => (
                <EventCard key={event.id} event={event} />
              ))}
            </div>
            <Link className="public-back-link" href="/tournaments">
              Explore all tournaments
              <Icon name="arrow" />
            </Link>
          </>
        ) : (
          <div className="arena-empty">
            <span className="empty-icon">
              <Icon name="tournament" size={30} />
            </span>
            <div>
              <h3>
                {available
                  ? "No tournaments yet."
                  : "Tournament updates unavailable."}
              </h3>
              <p>
                {available
                  ? "Upcoming events will appear here. Get your squad ready."
                  : "Refresh shortly to see published events."}
              </p>
            </div>
            <span className="arena-empty-tag">NEXT UP</span>
          </div>
        )}
        <div className="quick-links">
          <Link href="/teams">
            <span className="quick-icon">
              <Icon name="team" size={24} />
            </span>
            <span>
              <small>YOUR SQUAD</small>Build your team
            </span>
            <Icon name="arrow" />
          </Link>
          <Link href="/organiser">
            <span className="quick-icon">
              <Icon name="organiser" size={24} />
            </span>
            <span>
              <small>YOUR RULES</small>Host a tournament
            </span>
            <Icon name="arrow" />
          </Link>
        </div>
      </section>
    </>
  );
}
