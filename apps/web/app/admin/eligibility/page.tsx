import { AdminHeading, AdminGate } from '@/components/admin-shell';
import { staffAccess } from '@/lib/admin-server';
import { EligibilityManager } from '@/components/eligibility-manager';
export default async function Eligibility() { const access = await staffAccess(); if (!access.ok || !access.data.verified) return null; if (!access.data.capabilities.includes('eligibility:manage')) return <AdminGate status={403}/>; return <><AdminHeading title="Eligibility." label="PREPARE & QUALIFY" description="Publish requirements and review changes in readiness."/><div className="admin-page-content"><EligibilityManager/></div></>; }
