'use client';
import { message as errorText } from '@/lib/catalogue-client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon } from './icons';
import { MAX_TIMER_MS } from '@/lib/timers';

export function AdminNavigation({ capabilities, children }: { capabilities: string[]; children: React.ReactNode }) {
  const pathname = usePathname();
  const [expanded, setExpanded] = useState(false);
  const items = [
    { href: '/admin', label: 'Overview', icon: 'organiser', capability: 'admin:access' },
    { href: '/admin/staff', label: 'Permissions', icon: 'passkey', capability: 'staff:read' },
    { href: '/admin/governance', label: 'Organisations', icon: 'team', capability: 'staff:manage' },
    { href: '/admin/games', label: 'Games', icon: 'game', capability: 'titles:manage' },
    { href: '/admin/profiles', label: 'Handle reviews', icon: 'user', capability: 'profiles:confirm' },
    { href: '/admin/eligibility', label: 'Eligibility', icon: 'checklist', capability: 'eligibility:manage' },
    { href: '/admin/activity', label: 'Activity', icon: 'activity', capability: 'audit:read' },
  ] as const;
  return <><button type="button" className="staff-menu-toggle" aria-controls="staff-menu" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Close menu" : "Staff menu"}</button><div id="staff-menu" data-open={expanded}><nav aria-label="Administration">{items.filter(item => capabilities.includes(item.capability)).map(item => <Link key={item.href} href={item.href} onClick={() => setExpanded(false)} aria-current={pathname === item.href ? 'page' : undefined}><Icon name={item.icon}/>{item.label}</Link>)}</nav>{children}</div></>;
}

export function VerifyStaff({onVerified}: {onVerified?:()=>void} = {}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [request, setRequest] = useState<{
    id: string;
    options: PublicKeyCredentialRequestOptions;
    expires: number;
  } | null>(null);
  useEffect(() => {
    if (!request || busy) return;
    const timer = setTimeout(() => setRequest(null), Math.max(0, request.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [request, busy]);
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
      if (!request || Date.now() >= request.expires) {
        setRequest(null);
        const started = Date.now();
        const { challengeId, options } = await post('verify/options', {});
        setRequest({
          id: challengeId,
          options: PublicKeyCredential.parseRequestOptionsFromJSON(options),
          expires: started + Math.min(options.timeout ?? 60000, 60000),
        });
        return;
      }
      // Open the native chooser directly from the click, before any network await.
      const credential = await navigator.credentials.get({ publicKey: request.options }) as PublicKeyCredential | null;
      if (!credential) throw new Error('No passkey selected. Choose the passkey you enrolled for this site.');
      setRequest(null);
      await post('verify', { challengeId: request.id, response: credential.toJSON() });
      router.refresh(); onVerified?.();
    } catch (error) {
      setError(error instanceof DOMException && error.name === 'NotAllowedError' ? `Passkey approval did not finish. Open ${window.location.host} in the browser where you saved the passkey, or choose the device that holds it.` : errorText(error));
    } finally { setBusy(false); }
  }
  const label = request
    ? busy ? 'Waiting for passkey…' : 'Open passkey prompt'
    : busy ? 'Verifying…' : 'Verify passkey';
  return <>{error && <p className="auth-error" role="alert">{error}</p>}<button className="button" onClick={() => void verify()} disabled={busy}>{label}<Icon name="passkey"/></button></>;
}

export function AdminSessionBoundary({ until, children }: { until: string; children: React.ReactNode }) {
  const router = useRouter();
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => { clearTimeout(timer); const remaining = new Date(until).getTime() - Date.now(); if (remaining <= 0) { setExpired(true); router.refresh(); } else { setExpired(false); timer = setTimeout(check, Math.min(remaining, MAX_TIMER_MS)); } };
    check(); window.addEventListener('focus', check);
    return () => { clearTimeout(timer); window.removeEventListener('focus', check); };
  }, [until, router]);
  return expired ? <section className="admin-gate"><h1>Verify staff access.</h1><p>Your staff verification expired.</p><VerifyStaff/></section> : children;
}
