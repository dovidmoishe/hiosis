import { PageHeading } from "@/components/shell";
import { NotificationInbox } from "@/components/notification-inbox";
export default function Notifications() {
  return (
    <>
      <PageHeading
        title="Your inbox."
        description="Stay ready for the next match."
      />
      <div className="account-content">
        <NotificationInbox />
      </div>
    </>
  );
}
