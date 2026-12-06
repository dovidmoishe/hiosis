'use client';

import { Icon } from '@/components/icons';
import { HiosisMark } from './brand';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { authMessage, authRequest, completeEmail, loginPasskey, startEmail, type AuthConfig } from '@/lib/auth-client';

type WalletVerification = { email?: string; onVerified: () => void; onCancel: () => void };
export function AuthForm({ mode = 'sign-in', destination = '/dashboard', walletVerification }: { destination?: string; mode?: 'sign-in' | 'sign-up' | 'recovery'; walletVerification?: WalletVerification }) {
  const router = useRouter();
  const recovery = mode === 'recovery';
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [email, setEmail] = useState(walletVerification?.email ?? '');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<{ challengeId: string; otpEncryptionTargetBundle: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => { authRequest<AuthConfig>('config').then(setConfig).catch(e => setError(authMessage(e))); }, []);
  useEffect(() => {
    if (recovery || walletVerification) return;
    let active = true;
    authRequest('me').then(() => { if (active) router.replace(destination); }).catch(() => undefined);
    return () => { active = false; };
  }, [destination, recovery, router, walletVerification]);
  useEffect(() => { if (challenge) codeInput.current?.focus(); }, [challenge]);

  function finish() {
    if (walletVerification) walletVerification.onVerified();
    else { router.replace(destination); router.refresh(); }
  }
  async function send(event?: React.FormEvent) {
    event?.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await startEmail(email, recovery);
      setCode(''); setChallenge(next); setNotice(challenge ? 'New code sent.' : '');
    } catch (e) { setError(authMessage(e)); }
    finally { setBusy(false); }
  }
  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (!challenge) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result=await completeEmail(challenge.challengeId, challenge.otpEncryptionTargetBundle, code);
      if(result?.reviewRequired){setNotice(`Staff review requested. Reference: ${result.recoveryRequestId}. After approval, request a fresh email code in this browser.`);return;}
      finish();
    } catch (e) { setError(authMessage(e)); }
    finally { setBusy(false); }
  }
  async function passkey() {
    if (!config) return;
    setBusy(true); setError(''); setNotice('Approve the prompts on your device.');
    try { await loginPasskey(config); finish(); }
    catch (e) { setError(authMessage(e)); setNotice(''); }
    finally { setBusy(false); }
  }
  const unavailable = config !== null && !config.enabled;
  return <div className="auth-layout">
    <section className="auth-card" aria-labelledby="auth-title" aria-busy={busy}>
      {!walletVerification && <HiosisMark className="auth-insignia"/>}
      <h1 id="auth-title">{challenge ? 'Check your inbox.' : walletVerification ? 'Verify your wallet.' : recovery ? 'Recover account.' : mode === 'sign-up' ? 'Join Hiosis.' : 'Sign in.'}</h1>
      <p className="auth-intro">{challenge ? <>Code sent to <strong>{email}</strong>.</> : recovery ? 'Verify your email. Other sessions will be signed out.' : mode === 'sign-up' ? 'Verify your email to create your player account.' : 'Use your account email or a linked passkey.'}</p>
      {!config && !error && <p role="status" className="field-help">Connecting...</p>}
      {unavailable && <div className="auth-notice" role="status">Sign-in opens soon.</div>}
      {error && <div className="auth-error" role="alert">{error}</div>}
      {notice && <p className="auth-notice" role="status">{notice}</p>}
      {challenge ? <form onSubmit={verify} className="auth-fields">
        <label htmlFor="auth-code">Email verification code</label>
        <input ref={codeInput} id="auth-code" name="code" className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} minLength={6} required value={code} disabled={busy} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} aria-describedby="code-help"/>
        <p id="code-help" className="field-help">Expires in 5 minutes.</p>
        <button className="button" disabled={busy || code.length !== 6}>{busy ? 'Verifying...' : recovery ? 'Recover my account' : 'Verify and continue'}</button>
        <div className="auth-inline"><button type="button" className="text-button" disabled={busy} onClick={() => void send()}>Resend code</button><button type="button" className="text-button" disabled={busy} onClick={() => { setChallenge(null); setError(''); setNotice(''); }}>Change email</button></div>
      </form> : <>
        <form onSubmit={send} className="auth-fields">
          <label htmlFor="auth-email">{recovery ? 'Account email' : 'Email address'}</label>
          <input id="auth-email" name="email" type="email" autoComplete="email" maxLength={254} placeholder="you@example.com" required readOnly={!!walletVerification?.email} value={email} disabled={busy || unavailable} onChange={e => setEmail(e.target.value)}/>
          <button className="button" disabled={busy || !config?.enabled}>{busy ? 'Sending code...' : 'Continue with email'}</button>
        </form>
        {!recovery && <><div className="auth-divider"><span>OR</span></div><button type="button" className="button secondary full-width" disabled={busy || !config?.enabled} onClick={() => void passkey()}>{mode === 'sign-up' ? 'Already registered? Use a passkey' : 'Sign in with a passkey'} <Icon name="passkey"/></button></>}
      </>}
      <div className="auth-card-footer">{walletVerification ? <button type="button" className="text-button" disabled={busy} onClick={walletVerification.onCancel}>Back to ticket</button> : recovery ? <Link href="/sign-in">Back to sign in</Link> : <Link href="/recover">Recover account</Link>}</div>
    </section>
  </div>;
}
