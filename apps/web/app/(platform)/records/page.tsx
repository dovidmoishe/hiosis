import { PageHeading } from "@/components/shell";
import { RecordsWorkspace } from "@/components/records-workspace";
export default function Records() {
  return (
    <>
      <PageHeading
        title="Achievement desk."
      />
      <div className="account-content">
        <RecordsWorkspace />
      </div>
    </>
  );
}
