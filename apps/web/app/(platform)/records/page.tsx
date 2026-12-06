import { MemberWorkspace } from "@/components/member-workspace";
import { RecordsWorkspace } from "@/components/records-workspace";

export default function Page() {
  return (
    <MemberWorkspace title="Achievement desk." path="/records">
      <RecordsWorkspace />
    </MemberWorkspace>
  );
}
