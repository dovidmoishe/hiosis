'use client';

import { MAX_TIMER_MS } from '@/lib/timers';
import { DisclosureIcon, Icon } from './icons';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AccessRequired, PageHeading } from './shell';
import { addPasskey, AuthError, authMessage, authRequest, logout, type Account, type AuthConfig } from '@/lib/auth-client';

export function AccountDashboard() {
  const [account, setAccount] = useState<Account | null>(null);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([authRequest<Account>('me'), authRequest<AuthConfig>('config')]).then(([me, settings]) => { if (active) { setAccount(me); setName(me.user.displayName); setConfig(settings); } })
      .catch(e => { if (active && (!(e instanceof AuthError) || e.status !== 401)) setError(authMessage(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!account?.session.expiresAt) return;
    const left = new Date(account.session.expiresAt).getTime() - Date.now();
    // A longer delay would overflow the browser timer and fire immediately.
    if (left > MAX_TIMER_MS) return;
    const timer = window.setTimeout(() => { setAccount(null); setNotice('Your session expired. Sign in again to continue.'); }, Math.max(0, left));
    return () => window.clearTimeout(timer);
  }, [account]);
  async function refresh() {
    const me = await authRequest<Account>('me'); setAccount(me); setName(me.user.displayName);
  }
  async function action(task: () => Promise<void>, message: string) {
    setBusy(true); setError(''); setNotice('');
    try { await task(); setNotice(message); }
    catch (e) { if (e instanceof AuthError && e.status === 401) setAccount(null); setError(authMessage(e)); }
    finally { setBusy(false); }
  }
  if (loading) return <div className="loading-state" role="status"><span className="eyebrow">YOUR COMPETITIVE IDENTITY</span><h1>Opening your account…</h1></div>;
  if (!account) return <>{notice && <p className="account-banner" role="status">{notice}</p>}{error && <div className="account-banner auth-error" role="alert">{error} <button className="text-button" onClick={() => window.location.reload()}>Try again</button></div>}<AccessRequired area="Your dashboard."/></>;
  return <>
    <div className="account-heading"><PageHeading title="Your account."/><button className="button secondary small" disabled={busy} onClick={() => void action(async () => { await logout(); setAccount(null); }, 'You\u2019re signed out.')}>Sign out <Icon name="logout" size={16}/></button></div>
    <div className="account-content" aria-busy={busy}>
      {error && <div className="auth-error" role="alert">{error}</div>}
      {notice && <div className="success-notice" role="status">{notice}</div>}
      <div className="account-grid">
        <section className="account-card">
          <div className="card-title-row"><h2>Player profile</h2><span className="status-pill">{account.user.profileComplete ? 'Complete' : 'Finish setup'}</span></div>
          <p className="account-subtitle">{account.user.email}</p>
          <form className="auth-fields" onSubmit={e => { e.preventDefault(); void action(async () => { await authRequest('profile', { displayName: name }); await refresh(); }, 'Your player profile is saved.'); }}>
            <label htmlFor="display-name">Display name</label><input id="display-name" name="displayName" autoComplete="nickname" minLength={2} maxLength={40} required value={name} onChange={e => setName(e.target.value)} disabled={busy}/>
            <button className="button" disabled={busy}>Save profile</button>
          </form>
        </section>
        <section className="account-card wallet-card">
          <div className="card-title-row"><h2>Solana wallet</h2><span className="status-pill">{account.wallet.state === 'ready' ? 'Ready' : account.wallet.state === 'failed' ? 'Needs review' : account.wallet.state === 'disabled' ? 'Unavailable' : 'Preparing'}</span></div>
          <p className="account-subtitle">{account.wallet.state === 'ready' ? 'Connected to your player account.' : account.wallet.state === 'failed' ? 'Contact support to finish wallet setup.' : account.wallet.state === 'disabled' ? 'Wallet access is disabled.' : 'Waiting for wallet confirmation.'}</p>
          {account.wallet.error === 'PROVIDER_UNAVAILABLE' && <p className="field-help" role="status">Refresh interrupted. Try again.</p>}
          {account.wallet.accounts.length > 0 && <details className="wallet-details"><summary>Wallet details<DisclosureIcon/></summary>{account.wallet.accounts.map(a => <div className="wallet-address" key={`${a.network}:${a.address}`}><span className="tiny-label">SOLANA / {a.network.toUpperCase()}</span><code>{a.address}</code><button className="text-button" disabled={busy} onClick={() => void action(async () => { await navigator.clipboard.writeText(a.address); }, 'Wallet address copied.')}>Copy address <Icon name="copy" size={16}/></button></div>)}</details>}
          <button className="button secondary" disabled={busy || account.wallet.state === 'disabled'} onClick={() => void action(async () => { await authRequest('wallet/refresh', {}); await refresh(); }, 'Wallet status refreshed.')}>Refresh wallet status <Icon name="refresh"/></button>
        </section>
      </div>
      <details className="account-settings"><summary>Security &amp; account details<DisclosureIcon/></summary>
        <div className="settings-grid"><section><h2>Passkeys</h2>
          {account.passkeys.length > 0 && <ul className="passkey-list">{account.passkeys.map(p => <li key={p.id}>{p.name}<span className="status-pill">Connected</span></li>)}</ul>}
          <button className="button secondary" disabled={busy || !config} onClick={() => void action(async () => { await addPasskey(account, config!.rpId); await refresh(); }, 'Passkey linked to your existing account.')}>Add a passkey <Icon name="passkey"/></button>
          <Link className="recovery-link" href="/recover">Recover account</Link>
        </section><section><h2>Sessions</h2><p className="field-help">{account.session.expiresAt ? 'Sessions expire after 15 minutes.' : 'This browser stays signed in until you sign out.'}</p><p className="account-meta">PLAYER ID</p><code className="identity-id">{account.user.id}</code>
          <button className="text-button session-logout" disabled={busy} onClick={() => void action(async () => { await logout(true); setAccount(null); }, 'All Hiosis sessions are signed out.')}>Sign out everywhere <Icon name="logout" size={16}/></button>
        </section></div>
      </details>
    </div>
  </>;
}
