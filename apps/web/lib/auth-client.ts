'use client';

export type AuthConfig = { enabled: boolean; rpId: string; sessionSeconds: number; network: string };
export type Account = {
  user: { id: string; displayName: string; email: string; emailVerified: boolean; profileComplete: boolean };
  session: { expiresAt: string | null; publicKey: string };
  identity: { organisationId: string; userId: string };
  wallet: { state: string; error: string | null; accounts: { id: string; address: string; network: string }[] };
  passkeys: { id: string; name: string }[];
  network: string;
};
export class AuthError extends Error {
  constructor(message: string, public readonly status = 0) { super(message); }
}
export async function authRequest<T>(path: string, input?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/auth/${path}`, { method: input === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', headers: input === undefined ? {} : { 'Content-Type': 'application/json' }, body: input === undefined ? undefined : JSON.stringify(input), signal: AbortSignal.timeout(30_000) });
  } catch { throw new AuthError('Connection interrupted. Please try again.'); }
  const data = await response.json().catch(() => { throw new AuthError('Connection interrupted. Please try again.', response.ok ? 0 : response.status); });
  if (!response.ok) {
    const message = data.error?.message;
    throw new AuthError(typeof message === 'string' ? message : 'Unable to complete this request. Please try again.', response.status);
  }
  return data as T;
}

// No vendor-rendered components, hosted auth screens, wallet-connect UI or signing UI.
// The SDK supplies only browser cryptography, WebAuthn and Turnkey API transport.
async function keyClient(organisationId = '') {
  const { Turnkey } = await import('@turnkey/sdk-browser');
  const sdk = new Turnkey({ apiBaseUrl: 'https://api.turnkey.com', defaultOrganizationId: organisationId });
  const client = await sdk.indexedDbClient();
  await client.init();
  const publicKey = await client.getPublicKey();
  if (!publicKey) throw new AuthError('Secure browser storage is unavailable. Try another browser.');
  return { sdk, client, publicKey };
}

export async function startEmail(email: string, recovery: boolean) {
  const { publicKey } = await keyClient();
  return authRequest<{ challengeId: string; otpEncryptionTargetBundle: string; expiresAt: string }>('otp/start', { email, publicKey, purpose: recovery ? 'recovery' : 'login' });
}
const completions = new Map<string, { challengeId: string; verificationToken: string; loginSignature: unknown; signupSignature: unknown }>();
export async function completeEmail(challengeId: string, bundle: string, code: string) {
  // A network interruption after verification can retry the signed finish request
  // without asking Turnkey to consume the same code a second time. Memory only.
  const pending = completions.get(challengeId);
  if (pending) { const result=await authRequest<{reviewRequired?:boolean;recoveryRequestId?:string}>('otp/finish', pending); if(!result.reviewRequired)completions.delete(challengeId); return result; }
  const { client, publicKey } = await keyClient();
  const { encryptOtpCodeToBundle } = await import('@turnkey/crypto');
  const { getClientSignatureMessageForLogin, getClientSignatureMessageForSignup, SignatureFormat } = await import('@turnkey/core');
  const encryptedOtpBundle = await encryptOtpCodeToBundle(code, bundle, publicKey);
  const verified = await authRequest<{ verificationToken: string; rootUser: { userEmail: string } }>('otp/verify', { challengeId, encryptedOtpBundle });
  const login = getClientSignatureMessageForLogin({ verificationToken: verified.verificationToken, sessionPublicKey: publicKey });
  const signup = getClientSignatureMessageForSignup({ verificationToken: verified.verificationToken, email: verified.rootUser.userEmail, apiKeys: [], authenticators: [], oauthProviders: [] });
  const signed = async (message: string) => ({ publicKey, scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256', message, signature: await client.sign(message, SignatureFormat.Raw) });
  const completion = { challengeId, verificationToken: verified.verificationToken, loginSignature: await signed(login.message), signupSignature: await signed(signup.message) };
  completions.clear(); completions.set(challengeId, completion);
  const result=await authRequest<{reviewRequired?:boolean;recoveryRequestId?:string}>('otp/finish', completion);
  if(!result.reviewRequired)completions.delete(challengeId);
  return result;
}

export async function loginPasskey(config: AuthConfig) {
  if (!window.PublicKeyCredential) throw new AuthError('This browser does not support passkeys. Continue with email.');
  const { sdk, client, publicKey } = await keyClient();
  // Discover a credential without asking for an email/account lookup. The signed
  // Turnkey login below verifies possession; discovery alone never authenticates.
  const credential = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: config.rpId, userVerification: 'required', timeout: 60_000 } }) as PublicKeyCredential | null;
  if (!credential) throw new AuthError('No passkey was selected. Continue with email or try again.');
  const { organisationId } = await authRequest<{ organisationId: string }>('passkey/resolve', { credentialId: credential.id });
  const { session } = await sdk.passkeyClient({ rpId: config.rpId, userVerification: 'required', allowCredentials: [{ type: 'public-key', id: credential.rawId }] }).stampLogin({ organizationId: organisationId, publicKey, expirationSeconds: String(config.sessionSeconds) });
  const proof = await authRequest<{ challengeId: string; message: string }>('challenge', { publicKey });
  await authRequest('session', { providerSession: session, challengeId: proof.challengeId, signature: await client.sign(proof.message) });
}

export async function addPasskey(account: Account, rpId: string) {
  const { sdk, client, publicKey } = await keyClient(account.identity.organisationId);
  if (publicKey !== account.session.publicKey) throw new AuthError('This browser session has changed. Sign out and sign in again to add a passkey.');
  if (!window.isSecureContext || !window.PublicKeyCredential) throw new AuthError('Open the dashboard in a browser that supports passkeys on this address.');
  const passkey = await sdk.passkeyClient({ rpId, userVerification: 'required' }).createUserPasskey({ publicKey: { rp: { id: rpId, name: 'Hiosis' }, user: { name: account.user.email, displayName: account.user.displayName }, authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' } } });
  try {
    const { activity } = await client.createAuthenticators({ organizationId: account.identity.organisationId, userId: account.identity.userId, authenticators: [{ authenticatorName: 'Hiosis passkey', challenge: passkey.encodedChallenge, attestation: passkey.attestation }] });
    if (activity.status !== 'ACTIVITY_STATUS_COMPLETED') throw new AuthError('Turnkey has not confirmed this passkey. Refresh the dashboard to check its status.');
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError('The browser created the passkey, but Turnkey registration could not be confirmed. Refresh the dashboard to check your passkeys.');
  }
}

export async function logout(all = false) {
  try {
    await authRequest(all ? 'logout-all' : 'logout', {});
  } finally {
    // Remove the browser signing key even when the server session already expired.
    const { client } = await keyClient();
    await client.clear();
  }
}
export function authMessage(error: unknown) {
  if (signingCredentialUnavailable(error)) return 'Turnkey could not verify this browser credential. Continue with your account email to sign in again.';
  if (error instanceof AuthError) return error.message;
  if (error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name)) return 'Passkey request cancelled or timed out. Try again or continue with email.';
  return 'Unable to complete secure sign-in. Please try again.';
}

export class WalletVerificationRequired extends Error {}

function signingCredentialUnavailable(error: unknown) {
  if (!(error instanceof Error)) return false;
  if ('details' in error && Array.isArray(error.details)) {
    const missing = error.details.some((detail: unknown) =>
      typeof detail === 'object' && detail !== null && 'turnkeyErrorCode' in detail &&
      (detail.turnkeyErrorCode === 'API_KEY_EXPIRED' || detail.turnkeyErrorCode === 'PUBLIC_KEY_NOT_FOUND'));
    if (missing) return true;
  }
  return /\b(?:API_KEY_EXPIRED|PUBLIC_KEY_NOT_FOUND|expired api key)\b/i.test(error.message);
}

export async function signMarketTrade(account: Account, walletId: string, unsigned: string) {
  const wallet=account.wallet.accounts.find(w=>w.id===walletId && w.network==='devnet');
  if(!wallet || account.wallet.state!=='ready') throw new Error('A ready Devnet wallet is required.');
  const {client,publicKey}=await keyClient(account.identity.organisationId);
  if(publicKey!==account.session.publicKey)throw new WalletVerificationRequired();
  const hex=Array.from(atob(unsigned),c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  try {
    const {activity,signedTransaction}=await client.signTransaction({organizationId:account.identity.organisationId,signWith:wallet.address,unsignedTransaction:hex,type:'TRANSACTION_TYPE_SOLANA'});
    if(activity.status!=='ACTIVITY_STATUS_COMPLETED'||!signedTransaction)throw new Error('Turnkey did not approve the transaction.');
    return signedTransaction;
  } catch (error) {
    if (signingCredentialUnavailable(error)) throw new WalletVerificationRequired();
    throw error;
  }
}
