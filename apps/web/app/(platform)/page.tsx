import Link from "next/link";
import { publicData } from "@/lib/public-server";
import type { Discovery } from "@/lib/public-types";
import { EventCard } from "@/components/public-competition-ui";
import { Icon } from "@/components/icons";
import { PublicTime } from "@/components/public-time";

export const dynamic = "force-dynamic";

const destinations = [
  { title: "Live now", href: "/tournaments?status=live", icon: "live", tone: "rose" },
  { title: "Upcoming", href: "/tournaments?status=upcoming", icon: "calendar", tone: "peach" },
  { title: "Build your team", href: "/teams", icon: "team", tone: "sage" },
  { title: "Host a tournament", href: "/competitions", icon: "draw", tone: "lilac" },
] as const;

export default async function Home() {
  const [events, schedule] = await Promise.all([
    publicData<Discovery>("tournaments").catch(() => null),
    publicData<Discovery>("tournaments", new URLSearchParams({status: "upcoming"})).catch(() => null),
  ]);
  const upcoming = schedule?.items.slice().sort((a,b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)).slice(0,3) ?? [];
  return <div className="arena-dashboard">
    <header className="arena-heading"><h1>Arena</h1><div className="button-row"><a className="button" href="/riftfall/index.html">Play Riftfall</a><Link className="button secondary" href="/sign-up">Join Hiosis</Link></div></header>
    <nav className="arena-destinations" aria-label="Tournament tools">
      {destinations.map(item => <Link key={item.href} className={`arena-tile tone-${item.tone}`} href={item.href}>
        <span className="tile-symbol"><Icon name={item.icon} size={30}/></span>
        <strong>{item.title}</strong>
      </Link>)}
    </nav>
    <section className="arena-feed">
      <div className="section-heading"><h2>Tournaments</h2><Link className="text-action" href="/tournaments">Find tournaments <Icon name="arrow" size={15}/></Link></div>
      {events?.items.length ? <div className="public-event-grid">{events.items.slice(0,3).map(event=><EventCard key={event.id} event={event}/>)}</div>
        : <p className="arena-empty">{events ? "No tournaments yet." : "Updates temporarily unavailable"}</p>}
    </section>
    {!!upcoming.length && <section className="arena-agenda">
      <div className="section-heading"><h2>Upcoming starts</h2><Link className="text-action" href="/tournaments?status=upcoming">View schedule <Icon name="arrow" size={15}/></Link></div>
      <ul>{upcoming.map(event=><li key={event.id}><Link href={`/tournaments/${event.id}`}><span className="agenda-symbol"><Icon name="calendar"/></span><strong>{event.name}</strong><PublicTime value={event.startsAt}/><Icon name="arrow" size={16}/></Link></li>)}</ul>
    </section>}
  </div>;
}
