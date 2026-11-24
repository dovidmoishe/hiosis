import { TitleManager } from '@/components/title-manager';
import { AdminHeading, AdminGate } from '@/components/admin-shell';
import { staffAccess } from '@/lib/admin-server';
export default async function Games() { const access = await staffAccess(); if (!access.ok || !access.data.verified) return null; if (!access.data.capabilities.includes('titles:manage')) return <AdminGate status={403}/>; return <><AdminHeading label="TITLE CATALOGUE" title="Games." description="Publish titles and set competition defaults."/><div className="admin-page-content"><TitleManager/></div></>; }
