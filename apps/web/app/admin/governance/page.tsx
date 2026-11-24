import {GovernanceConsole} from '@/components/governance-console';
import {staffAccess} from '@/lib/admin-server';
import {AdminHeading} from '@/components/admin-shell';
export default async function Page(){const access=await staffAccess();if(!access.ok||!access.data.verified)return null;return <><AdminHeading label="ORGANISATIONS & STAFF" title="Governance." description="Manage organisations, staff assignments and recovery reviews."/><GovernanceConsole platform/></>;}
