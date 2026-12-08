import { MemberWorkspace } from "@/components/member-workspace";
import { BroadcastStudio } from "@/components/broadcast-studio";

export default function Page() {
  return (
    <MemberWorkspace title="Go live." path="/broadcast">
      <BroadcastStudio />
    </MemberWorkspace>
  );
}
