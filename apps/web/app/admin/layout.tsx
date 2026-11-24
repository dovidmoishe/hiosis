import type { Metadata } from 'next';
import { AdminGate, AdminShell, StaffPasskeyGate } from '@/components/admin-shell';
import { staffAccess } from '@/lib/admin-server';
export const metadata: Metadata = { title: 'Control room', robots: { index: false, follow: false } };
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const access = await staffAccess();
  return <AdminShell access={access.ok ? access.data : undefined}>{!access.ok ? <AdminGate status={access.status}/> : !access.data.verified ? <StaffPasskeyGate/> : children}</AdminShell>;
}
