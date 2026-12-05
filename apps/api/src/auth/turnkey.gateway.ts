import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Turnkey } from '@turnkey/sdk-server';
import {
  verifySessionJwtSignature,
  verifyOtpVerificationToken,
} from '@turnkey/crypto';
import { authConfig } from './auth.config';

export const SOLANA_ACCOUNT = {
  curve: 'CURVE_ED25519' as const,
  pathFormat: 'PATH_FORMAT_BIP32' as const,
  path: "m/44'/501'/0'/0'",
  addressFormat: 'ADDRESS_FORMAT_SOLANA' as const,
};
export const WALLET_NAME = 'Immortalz identity';
export type ClientSignature = {
  publicKey: string;
  scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256';
  message: string;
  signature: string;
};

export function createdOrganisation(activity: {
  status: string;
  result?: {
    createSubOrganizationResultV8?: { subOrganizationId: string };
    createSubOrganizationResultV9?: { subOrganizationId: string };
  };
}) {
  const result =
    activity.result?.createSubOrganizationResultV8 ??
    activity.result?.createSubOrganizationResultV9;
  if (
    activity.status !== 'ACTIVITY_STATUS_COMPLETED' ||
    !result?.subOrganizationId
  )
    throw new ServiceUnavailableException(
      'Account creation is awaiting confirmation',
    );
  return { subOrganizationId: result.subOrganizationId };
}

@Injectable()
export class TurnkeyGateway {
  readonly config = authConfig();
  private readonly sdk = this.config.enabled
    ? new Turnkey({
        apiBaseUrl: 'https://api.turnkey.com',
        defaultOrganizationId: this.config.organisationId,
        apiPublicKey: this.config.publicKey,
        apiPrivateKey: this.config.privateKey,
        activityPoller: { intervalMs: 500, numRetries: 12 },
      })
    : null;

  private client() {
    if (!this.sdk)
      throw new ServiceUnavailableException('Account access is not configured');
    return this.sdk.apiClient();
  }
  init(email: string, identifier: string) {
    return this.client().initOtp({
      otpType: 'OTP_TYPE_EMAIL',
      contact: email,
      appName: 'Immortalz Gaming',
      otpLength: 6,
      alphanumeric: false,
      expirationSeconds: '300',
      userIdentifier: identifier,
    });
  }
  verify(otpId: string, encryptedOtpBundle: string) {
    return this.client().verifyOtp({
      otpId,
      encryptedOtpBundle,
      expirationSeconds: '300',
    });
  }
  async verificationClaims(token: string) {
    try {
      return await verifyOtpVerificationToken(token);
    } catch {
      throw new UnauthorizedException('Verification has expired or is invalid');
    }
  }
  async organisations(email: string) {
    return (
      await this.client().getVerifiedSubOrgIds({
        filterType: 'EMAIL',
        filterValue: email,
      })
    ).organizationIds;
  }
  async namedOrganisations(name: string) {
    return (
      await this.client().getSubOrgIds({
        filterType: 'NAME',
        filterValue: name,
      })
    ).organizationIds;
  }
  async passkeyOrganisations(credentialId: string) {
    return (
      await this.client().getSubOrgIds({
        filterType: 'CREDENTIAL_ID',
        filterValue: credentialId,
      })
    ).organizationIds;
  }
  async create(
    email: string,
    name: string,
    token: string,
    clientSignature: ClientSignature,
  ) {
    const response = await this.client().createSubOrganization({
      subOrganizationName: name,
      rootQuorumThreshold: 1,
      rootUsers: [
        {
          userName: 'Immortalz player',
          userEmail: email,
          apiKeys: [],
          authenticators: [],
          oauthProviders: [],
        },
      ],
      wallet: { walletName: WALLET_NAME, accounts: [SOLANA_ACCOUNT] },
      disableEmailAuth: true,
      disableEmailRecovery: true,
      disableSmsAuth: true,
      disableOtpEmailAuth: false,
      verificationToken: token,
      clientSignature,
    });
    // sdk-server 8.9.1 submits V8 but flattens the V9 result key.
    return createdOrganisation(response.activity);
  }
  async login(
    organisationId: string,
    token: string,
    publicKey: string,
    clientSignature: ClientSignature,
    recovery: boolean,
  ) {
    return this.client().otpLogin({
      organizationId: organisationId,
      verificationToken: token,
      publicKey,
      clientSignature,
      expirationSeconds: String(this.config.sessionSeconds),
      invalidateExisting: recovery,
    });
  }
  async sessionClaims(token: string) {
    try {
      if (
        token.length > 8192 ||
        token.split('.').length !== 3 ||
        !(await verifySessionJwtSignature(token))
      )
        throw new Error();
      const body = JSON.parse(
        Buffer.from(token.split('.')[1], 'base64url').toString(),
      ) as Record<string, unknown>;
      if (
        typeof body.exp !== 'number' ||
        !Number.isSafeInteger(body.exp) ||
        body.exp * 1000 <= Date.now() ||
        body.session_type !== 'SESSION_TYPE_READ_WRITE' ||
        typeof body.user_id !== 'string' ||
        typeof body.organization_id !== 'string' ||
        typeof body.public_key !== 'string' ||
        !/^(02|03)[a-f0-9]{64}$/i.test(body.public_key)
      )
        throw new Error();
      return {
        userId: body.user_id,
        organisationId: body.organization_id,
        publicKey: body.public_key,
        expiresAt: new Date(
          Math.min(
            body.exp * 1000,
            Date.now() + this.config.sessionSeconds * 1000,
          ),
        ),
      };
    } catch {
      throw new UnauthorizedException('Sign in again to continue');
    }
  }
  async user(organisationId: string, userId: string) {
    return (
      await this.client().getUser({ organizationId: organisationId, userId })
    ).user;
  }
  async identityWallet(organisationId: string) {
    const found = (
      await this.client().getWallets({ organizationId: organisationId })
    ).wallets.filter((w) => w.walletName === WALLET_NAME);
    if (found.length !== 1) return null;
    const accounts = (
      await this.client().getWalletAccounts({
        organizationId: organisationId,
        walletId: found[0].walletId,
      })
    ).accounts;
    const account = accounts.find(
      (a) =>
        a.curve === SOLANA_ACCOUNT.curve &&
        a.addressFormat === SOLANA_ACCOUNT.addressFormat &&
        a.path === SOLANA_ACCOUNT.path,
    );
    return account
      ? {
          walletId: found[0].walletId,
          address: account.address,
          path: account.path,
        }
      : null;
  }
}
