import { PageHeading } from "@/components/shell";
import { NotificationInbox } from "@/components/notification-inbox";
export default function Notifications() {
  return (
    <>
      <PageHeading
        title="Your inbox."
      />
      <div className="account-content">
        <NotificationInbox />
      </div>
    </>
  );
}
