'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon } from './icons';

export function AdminNavigation({ capabilities }: { capabilities: string[] }) {
  const pathname = usePathname();
  const items = [
    { href: '/admin', label: 'Overview', icon: 'organiser', capability: 'admin:access' },
    { href: '/admin/staff', label: 'Staff access', icon: 'team', capability: 'staff:read' },
    { href: '/admin/governance', label: 'Organisations', icon: 'organiser', capability: 'staff:manage' },
    { href: '/admin/games', label: 'Games', icon: 'arena', capability: 'titles:manage' },
    { href: '/admin/profiles', label: 'Handle reviews', icon: 'user', capability: 'profiles:confirm' },
    { href: '/admin/eligibility', label: 'Eligibility', icon: 'activity', capability: 'eligibility:manage' },
    { href: '/admin/activity', label: 'Activity', icon: 'activity', capability: 'audit:read' },
  ] as const;
  return <nav aria-label="Administration">{items.filter(item => capabilities.includes(item.capability)).map(item => <Link key={item.href} href={item.href} aria-current={pathname === item.href ? 'page' : undefined}><Icon name={item.icon}/>{item.label}</Link>)}</nav>;
}

export function VerifyStaff({onVerified}: {onVerified?:()=>void} = {}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function post(path: string, input: unknown) {
    const response = await fetch(`/api/admin/${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(30_000) });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.error?.message === 'string' ? data.error.message : 'Unable to verify staff access.');
    return data;
  }
  async function verify() {
    setBusy(true); setError('');
    try {
      if (!window.PublicKeyCredential || !PublicKeyCredential.parseRequestOptionsFromJSON) throw new Error('Use a current Chrome or Edge browser to verify your passkey.');
      const { challengeId, options } = await post('verify/options', {});
      const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) }) as PublicKeyCredential | null;
      if (!credential) throw new Error('No passkey was selected. Try again.');
      await post('verify', { challengeId, response: credential.toJSON() });
      router.refresh(); onVerified?.();
    } catch (error) {
      setError(error instanceof DOMException && error.name === 'NotAllowedError' ? 'Passkey check cancelled or timed out. Try again.' : error instanceof Error ? error.message : 'Unable to verify staff access. Try again.');
    } finally { setBusy(false); }
  }
  return <>{error && <p className="auth-error" role="alert">{error}</p>}<button className="button" onClick={() => void verify()} disabled={busy}>{busy ? 'Verifying...' : 'Verify passkey'}<Icon name="passkey"/></button></>;
}

export function AdminSessionBoundary({ until, children }: { until: string; children: React.ReactNode }) {
  const router = useRouter();
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => { clearTimeout(timer); const remaining = new Date(until).getTime() - Date.now(); if (remaining <= 0) { setExpired(true); router.refresh(); } else { setExpired(false); timer = setTimeout(check, remaining); } };
    check(); window.addEventListener('focus', check);
    return () => { clearTimeout(timer); window.removeEventListener('focus', check); };
  }, [until, router]);
  return expired ? <section className="admin-gate"><h1>Verify staff access.</h1><p>Your staff verification expired.</p><VerifyStaff/></section> : children;
}
