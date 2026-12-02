import Link from "next/link";
import { notFound } from "next/navigation";
import { publicData, publicId } from "@/lib/public-server";
import type { PublicEvent, Standings } from "@/lib/public-types";
import { StandingsTable } from "@/components/public-competition-ui";
import { PublicTime } from "@/components/public-time";
type SeasonView = {
  season: {
    id: string;
    name: string;
    gameId: string;
    gameName: string;
    startsAt: string;
    endsAt: string;
  };
  competitions: { event: PublicEvent; standings: Standings | null }[];
};
export default async function Season({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!publicId.test(id)) notFound();
  const data = await publicData<SeasonView>(`seasons/${id}`);
  if (!data) notFound();
  return (
    <div className="public-workspace">
      <Link
        className="public-back-link"
        href={`/tournaments?gameId=${data.season.gameId}`}
      >
        All {data.season.gameName} tournaments
      </Link>
      <header className="public-event-hero">
        <div>
          <p className="public-game-label">
            {data.season.gameName} / Official Immortalz
          </p>
          <h1>{data.season.name}</h1>
          <p>
            <PublicTime value={data.season.startsAt} /> to{" "}
            <PublicTime value={data.season.endsAt} />
          </p>
        </div>
      </header>
      <p className="public-organiser">
        Each championship keeps its own published table. Community and publisher
        results are separate.
      </p>
      {data.competitions.map((c) => (
        <section className="public-detail-section" key={c.event.id}>
          <div className="public-section-heading">
            <h2>
              <Link href={`/tournaments/${c.event.id}`}>{c.event.name}</Link>
            </h2>
          </div>
          <StandingsTable standings={c.standings} />
        </section>
      ))}
    </div>
  );
}
