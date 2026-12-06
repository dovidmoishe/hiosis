import { cookies } from "next/headers";
import { PageHeading } from "@/components/shell";
import { TeamsWorkspace } from "@/components/teams-workspace";

export default async function Teams() {
  const hasSession = (await cookies()).has("immortalz_session");
  return (
    <>
      <PageHeading title="Teams" />
      <div className="account-content">
        <TeamsWorkspace hasSession={hasSession} />
      </div>
    </>
  );
}
