import { PublicMatchPage, matchMetadata } from "@/components/public-match-page";
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return matchMetadata((await params).id);
}
export default async function Watch({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <PublicMatchPage id={(await params).id} />;
}
