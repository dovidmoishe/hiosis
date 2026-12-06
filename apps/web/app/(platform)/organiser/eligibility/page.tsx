import { MemberWorkspace } from "@/components/member-workspace";
import { EligibilityManager } from "@/components/eligibility-manager";

export default function Page() {
  return (
    <MemberWorkspace title="Competition readiness." path="/organiser/eligibility">
      <EligibilityManager />
    </MemberWorkspace>
  );
}
