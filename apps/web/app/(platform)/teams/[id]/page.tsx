import { cookies } from "next/headers";
import { TeamHistory } from "@/components/team-history";
import { PageHeading } from "@/components/shell";
import { PublicTeam } from "@/components/teams-workspace";
export default async function Team({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <>
      <PageHeading title="Team profile." />
      <div className="account-content">
        <PublicTeam id={id} hasSession={(await cookies()).has("immortalz_session")} />
        <TeamHistory id={id} />
      </div>
    </>
  );
}
