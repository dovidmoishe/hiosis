# Custom authentication and embedded Solana identity

The visible UI is entirely owned by Immortalz: `/sign-up`, `/sign-in`, `/recover`, and `/dashboard`. There is no Turnkey UI kit, hosted login, vendor modal, or external-wallet requirement. The browser uses headless SDK methods for WebAuthn, non-extractable P-256 session keys in IndexedDB, encrypted OTP bundles and signed Turnkey requests. OS/browser passkey prompts are native security prompts.

## Development configuration

Set these three values together in the ignored `apps/api/.env`:

```dotenv
TURNKEY_ORGANIZATION_ID=
TURNKEY_API_PUBLIC_KEY=
TURNKEY_API_PRIVATE_KEY=
```

The user has deferred entering these credentials. All blank leaves auth unavailable; partial or malformed configuration fails startup. No sandbox code, test password or development identity bypass exists in the runtime application. Public pages and health checks remain available while authentication is unconfigured.

The backend's `WEB_ORIGIN` determines the passkey relying-party hostname. Use one consistent browser hostname, normally `http://localhost:3000` during development. Set the same canonical `WEB_ORIGIN` in `apps/web/.env.local`; the web server requires it in production for same-origin mutation checks. Production uses HTTPS and Secure cookies. Passkeys enrolled on localhost do not transfer to a different production relying-party hostname.

Run migrations with `pnpm db:migrate` and restart the API after editing its environment. No Solana RPC, funds or transaction is required to create a wallet address.

## Turnkey project setup

Use a dedicated parent-organisation API user. Permit the current `INIT_OTP_V3`, `VERIFY_OTP_V2`, `OTP_LOGIN_V2` and `CREATE_SUB_ORGANIZATION_V8` activities, scoped to this application's parent organisation and permitted sub-organisations. Permit the required read operations: verified/sub-organisation lookup, users, wallets and wallet accounts. Enable OTP email authentication. Do not copy the backend API key into a user sub-organisation, grant unrestricted signing/export authority, or expose an arbitrary `apiProxy`/`serverSign` endpoint.

The sub-organisation's root user is the player, with email OTP enabled. Legacy email authentication/recovery and SMS are disabled at creation. A single ED25519 Solana account at `m/44'/501'/0'/0'` is included in the same sub-organisation creation. The parent API key is not made a root user of player accounts. Privileged application permissions are not granted by authentication.

Installed SDKs are pinned in the lockfile: SDK Server 8.9.1, SDK Browser 8.8.0, crypto 2.13.4, and Core 2.14.1. Core supplies canonical client-signature message helpers; no Wallet Kit components are imported. Validate project policies against these activity versions before live testing.

## Email onboarding and login

1. The browser creates/loads a non-extractable session key, then submits an email and its public key. The API normalises the email and persists a five-minute challenge after requesting the code from Turnkey.
2. The browser encrypts the six-digit code and its public key using Turnkey's signed encryption target. Only the encrypted bundle crosses the application backend.
3. The API verifies the returned verification token's signature, expiry, contact, parent organisation and key binding; it stores only a token hash. The attempt counter is committed before contacting Turnkey, so failures cannot roll back the three-attempt limit.
4. The browser signs the SDK's canonical signup/login messages. The API resolves the verified contact's sub-organisation or creates a new player sub-organisation and Solana wallet, then logs in through Turnkey.
5. The API verifies the signed session, organisation, user and key. It creates one stable Immortalz identity, a wallet reference and an opaque 15-minute application session. Sessions store hashes, never raw bearer tokens. Account identity is not automatically merged by email.
6. The Next.js BFF sets a host-only HttpOnly, SameSite Strict cookie, Secure in production. It strips the application bearer token from JSON. Only an allowlist of auth endpoints is forwarded. NestJS verifies the session and account status on protected requests; login grants zero staff capabilities.

Rate windows are durable in PostgreSQL, shared across API replicas: three code sends per contact per three minutes, three verification attempts per challenge, and bounded session/wallet operations. The coarse network limit uses the API connection's IP; with a BFF this is a shared proxy bucket. Before public release, configure ingress-level per-client abuse controls and size that shared limit for the deployed proxy topology. Arbitrary forwarded-IP headers are never trusted by this implementation. Captcha/ingress tuning remains a release-hardening concern.

## Provisioning failures

A unique durable reservation prevents concurrent remote creation, while local identity writes are serialised per verified contact. A separately committed `auth_provisioning` marker records that a remote create was attempted before remote I/O and before the local identity transaction. A later identity rollback cannot erase it. The reservation is made without holding another pool connection, including when the pool has only one connection. Subsequent attempts reconcile verified contact/name/recorded organisation references. They do not send another create after an ambiguous failure with no confirmed remote organisation. Support must inspect the provider activity and confirm the outcome before clearing a genuinely failed marker; never delete markers automatically or on a timer.

Wallet refresh reads the authoritative named wallet/account and upserts references. It never creates another remote wallet. A provider outage leaves the account and prior wallet data intact; an absent or ambiguous named wallet is marked `WALLET_REVIEW_REQUIRED`. Staff can repair the intended remote account and the user can refresh again. A changed wallet ID is held for review rather than silently changing the user's identity. Detailed provider errors are not returned to clients.

## Passkeys, recovery and logout

An authenticated player explicitly chooses **Add a passkey**. The browser session key signs authenticator enrollment directly to Turnkey for that same user; the application backend never signs as the player. The dashboard reads the resulting authenticator list from Turnkey. Passkey login discovers the credential, resolves its known sub-organisation and obtains a Turnkey-signed session. This initial implementation can show two native prompts (discovery and signed login). The API additionally requires a one-use, 60-second challenge signed by the matching session key before exchanging the JWT. A provider session cannot be exchanged again after application logout.

Recovery verifies the existing account's email, creates no replacement account, asks Turnkey to invalidate previous login sessions and revokes previous Immortalz sessions transactionally. The player can then add a replacement passkey while retaining the same player ID, wallet and history. If the email is lost, the user must use a previously enrolled passkey or contact support; there is no unaudited manual identity reassignment.

Logout revokes the application session and clears its cookie and local browser key; **Sign out everywhere** revokes all application sessions. Any remaining provider session key expires at the provider deadline (at most 15 minutes); logout does not claim remote deletion of every Turnkey key on other devices. Recovery explicitly invalidates previous provider login sessions. The dashboard expires its private view at the application deadline; protected API calls reject expired/revoked/disabled/anonymised accounts.

Recovery for an account with active grants, match assignments, trusted staff credentials or organisation/tournament ownership creates a pending review instead of a session. The response is HTTP 200 with `reviewRequired` and a reference; the cookie gateway must not set a login cookie. The review binds the exact application identity, recovering browser public-key hash and immutable provider credential ID/key-hash snapshot. Two different current platform administrators with `staff:manage` must independently verify identity in `/admin/governance`; neither may be the requester. Reviews expire after 24 hours, rejection closes the request, and consumption rechecks reviewer authority under the staff-management transaction lock. Approved recovery can use a fresh verified OTP after the original code expires, but only with the same browser key; approval consumes once and old application sessions are revoked.

Staff grants/organiser ownership require explicit provisioning of trusted passkeys. Newly added Turnkey passkeys alone do not change that trust; step-up uses only registered credentials matching the local approved fingerprints. For a lost staff passkey, ordinary email sign-in can open the account dashboard to enrol a replacement; then start recovery in that browser so the review captures it. Reviewers confirm the intended replacement fingerprint independently before approving. Do not clear browser storage or sign out during the pending review, because that replaces the browser key. First-time staff provisioning records existing registered passkeys; later tournament creation must require successful step-up before assigning ownership. No provider private key is stored locally. See `docs/ADMIN_WORKSPACE.md` for operational steps. The current session metadata is not proof that a particular authentication method was used. No role selector or client-supplied method name can grant staff authority.

## Verification and remaining live gate

`pnpm test:server` includes native PostgreSQL/Nest auth integration tests with only the Turnkey network boundary replaced. They exercise signup races, code limits, identity continuity, profile updates, recovery revocation, key-possession proofs, replay rejection, account disable/revocation and read-only wallet reconciliation. Unit checks reject forged real-crypto tokens and assert the installed SDK serialises the selected activity versions and Solana account configuration.

`pnpm smoke:auth` tests the actual production Next.js BFF and custom UI using a loopback-only upstream fixture. It checks unavailable auth, email/code/recovery forms, responsive account views, origin/body/endpoint restrictions, cookie flags, token isolation, profile/wallet presentation and logout. The fixture exists only in the test script and is never imported by either app. These checks do not prove Turnkey email delivery, actual WebAuthn enrollment/login, or live wallet creation.

After credentials are supplied, run a real signup, repeat login, passkey enrollment/login, recovery, logout/expiry and provisioning-failure rehearsal. Check Turnkey shows exactly one intended sub-organisation/wallet/account, the same Immortalz user ID survives every login/recovery, and there are no unexpected signing/export permissions. Phase 4's live acceptance gate stays open until this evidence exists.

Current primary references: [encrypted email OTP](https://docs.turnkey.com/features/authentication/email), [OTP migration and signatures](https://docs.turnkey.com/features/authentication/otp-migration-guide), [backend session validation](https://docs.turnkey.com/features/authentication/backend-setup), and [session lifecycle](https://docs.turnkey.com/features/authentication/sessions/overview), reviewed 2026-11-17.

## Administration workspace

The same application now has a separate `/admin` layout and session-bound passkey verification before privileged reads. See `docs/ADMIN_WORKSPACE.md` for capability boundaries, verification expiry, migrations and remaining staff/provider acceptance. Application signup never automatically grants administration.
