import { ProfileReviews } from '@/components/profile-reviews';
import { AdminHeading, AdminGate } from '@/components/admin-shell';
import { staffAccess } from '@/lib/admin-server';
export default async function Profiles() { const access = await staffAccess(); if (!access.ok || !access.data.verified) return null; if (!access.data.capabilities.includes('profiles:confirm')) return <AdminGate status={403}/>; return <><AdminHeading label="PLAYER IDENTITIES" title="Handle reviews." description="Review manually submitted player handles."/><div className="admin-page-content"><ProfileReviews/></div></>; }
