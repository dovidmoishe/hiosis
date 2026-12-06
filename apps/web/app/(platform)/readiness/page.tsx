import { MemberWorkspace } from "@/components/member-workspace";
import { PlayerReadiness } from "@/components/readiness";

export default function Readiness() {
  return (
    <MemberWorkspace title="Get competition ready." path="/readiness">
      <PlayerReadiness />
    </MemberWorkspace>
  );
}
