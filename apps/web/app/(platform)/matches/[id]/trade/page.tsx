import Link from "next/link";
import { notFound } from "next/navigation";
import { FixtureMarket } from "@/components/fixture-market";
import { publicData, publicId } from "@/lib/public-server";
import { slotLabel, type MatchView } from "@/lib/public-types";

export const metadata = { title: "Trader view" };

export default async function TradePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!publicId.test(id)) notFound();
  const data = await publicData<MatchView>(`matches/${id}`);
  if (!data || data.match.format !== "single_elimination") notFound();
  return <div className="public-workspace">
    <Link className="public-back-link" href={`/matches/${id}`}>Match details</Link>
    <header className="public-match-heading"><div>
      <p className="public-game-label">{data.event.name} / Match {data.match.ordinal}</p>
      <h1>{data.slots.map(slotLabel).join(" vs ")}</h1>
    </div></header>
    <FixtureMarket key={id} id={id} slots={data.slots} preMatch={["scheduled","awaiting_attendance"].includes(data.match.state)} desk />
  </div>;
}
