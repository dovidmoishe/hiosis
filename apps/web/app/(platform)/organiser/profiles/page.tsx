import { MemberWorkspace } from "@/components/member-workspace";
import { ProfileReviews } from "@/components/profile-reviews";

export default function Page() {
  return (
    <MemberWorkspace title="Handle reviews." path="/organiser/profiles">
      <ProfileReviews />
    </MemberWorkspace>
  );
}
