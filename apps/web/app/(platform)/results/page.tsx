import { MemberWorkspace } from "@/components/member-workspace";
import { ResultsWorkspace } from "@/components/results-workspace";

export default function Page() {
  return (
    <MemberWorkspace title="Result desk." path="/results">
      <ResultsWorkspace />
    </MemberWorkspace>
  );
}
