import { PageHeading } from "@/components/shell";
import { RecordsWorkspace } from "@/components/records-workspace";
export default function Records() {
  return (
    <>
      <PageHeading
        title="Achievement desk."
        description="Give verified performance a lasting record."
      />
      <div className="account-content">
        <RecordsWorkspace />
      </div>
    </>
  );
}
