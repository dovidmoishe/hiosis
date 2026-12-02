import { PageHeading } from "@/components/shell";
import { ResultsWorkspace } from "@/components/results-workspace";
export default function Results() {
  return (
    <>
      <PageHeading
        title="Result desk."
        description="Record the match. Verify the outcome."
      />
      <div className="account-content">
        <ResultsWorkspace />
      </div>
    </>
  );
}
