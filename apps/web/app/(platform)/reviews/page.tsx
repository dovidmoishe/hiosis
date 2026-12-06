import { MemberWorkspace } from "@/components/member-workspace";
import { ReviewWorkspace } from "@/components/review-workspace";

export default function Page() {
  return (
    <MemberWorkspace title="Review desk." path="/reviews">
      <ReviewWorkspace />
    </MemberWorkspace>
  );
}
