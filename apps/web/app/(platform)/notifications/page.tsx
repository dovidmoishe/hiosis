import { MemberWorkspace } from "@/components/member-workspace";
import { NotificationInbox } from "@/components/notification-inbox";

export default function Page() {
  return (
    <MemberWorkspace title="Your inbox." path="/notifications">
      <NotificationInbox />
    </MemberWorkspace>
  );
}
