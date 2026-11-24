import { notFound } from "next/navigation";
import { publicData, publicId, publicCanonical } from "@/lib/public-server";
import type { MatchView } from "@/lib/public-types";
import { MatchViewContent } from "./match-view";
export async function matchMetadata(id: string) {
  if (!publicId.test(id)) return { title: "Match unavailable" };
  const data = await publicData<MatchView>(`matches/${id}`);
  return {
    title: data
      ? `Match ${data.match.ordinal} / ${data.event.name}`
      : "Match unavailable",
    alternates: { canonical: publicCanonical(`/matches/${id}`) },
  };
}
export async function PublicMatchPage({ id }: { id: string }) {
  if (!publicId.test(id)) notFound();
  const data = await publicData<MatchView>(`matches/${id}`);
  if (!data) notFound();
  return <MatchViewContent key={id} initial={data} />;
}
