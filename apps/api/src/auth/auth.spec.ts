import { generateKeyPairSync, ECDH } from 'node:crypto';
import { Turnkey } from '@turnkey/sdk-server';
import { authConfig } from './auth.config';
import {
  createdOrganisation,
  SOLANA_ACCOUNT,
  TurnkeyGateway,
} from './turnkey.gateway';

describe('headless authentication configuration and vendor contracts', () => {
  it('reads the completed signup activity even when the SDK omits the flattened organisation ID', () => {
    const result = {
      createSubOrganizationResultV8: { subOrganizationId: 'test-org' },
    };
    expect(
      createdOrganisation({ status: 'ACTIVITY_STATUS_COMPLETED', result }),
    ).toEqual({ subOrganizationId: 'test-org' });
    expect(() =>
      createdOrganisation({ status: 'ACTIVITY_STATUS_PENDING', result }),
    ).toThrow();
    expect(() =>
      createdOrganisation({ status: 'ACTIVITY_STATUS_COMPLETED', result: {} }),
    ).toThrow();
  });
  it('keeps unconfigured auth unavailable and rejects partial/malformed credentials', () => {
    expect(authConfig({}).enabled).toBe(false);
    expect(authConfig({}).network).toBe('devnet');
    expect(() => authConfig({ TURNKEY_ORGANIZATION_ID: 'partial' })).toThrow();
    expect(() =>
      authConfig({
        TURNKEY_ORGANIZATION_ID: 'wrong',
        TURNKEY_API_PUBLIC_KEY: 'wrong',
        TURNKEY_API_PRIVATE_KEY: 'wrong',
      }),
    ).toThrow();
  });

  it('rejects unsigned, tampered and malformed provider sessions without a configurable signing-key bypass', async () => {
    const gateway = new TurnkeyGateway();
    for (const token of [
      'not-a-token',
      'a.b.c',
      `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ exp: 9999999999, user_id: 'attacker', organization_id: 'foreign' })).toString('base64url')}.unsigned`,
    ]) {
      await expect(gateway.sessionClaims(token)).rejects.toThrow(
        'Sign in again',
      );
    }
    await expect(gateway.verificationClaims('not-signed')).rejects.toThrow(
      'Verification has expired',
    );
  });

  it('serialises the current encrypted OTP activities and a Solana-only signup through the installed SDK', async () => {
    const key = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
    }).privateKey.export({ format: 'jwk' });
    const point = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(key.x!, 'base64url'),
      Buffer.from(key.y!, 'base64url'),
    ]);
    const publicKey = (
      ECDH.convertKey(
        point,
        'prime256v1',
        undefined,
        undefined,
        'compressed',
      ) as Buffer
    ).toString('hex');
    const client = new Turnkey({
      apiBaseUrl: 'https://api.turnkey.com',
      defaultOrganizationId: '00000000-0000-4000-8000-000000000001',
      apiPublicKey: publicKey,
      apiPrivateKey: Buffer.from(key.d!, 'base64url').toString('hex'),
    }).apiClient();
    const init = await client.stampInitOtp({
      otpType: 'OTP_TYPE_EMAIL',
      contact: 'user@example.com',
      appName: 'Immortalz Gaming',
    });
    const verified = await client.stampVerifyOtp({
      otpId: 'fixture',
      encryptedOtpBundle: 'encrypted-only',
    });
    const signature = {
      publicKey,
      scheme: 'CLIENT_SIGNATURE_SCHEME_API_P256' as const,
      message: 'fixture',
      signature: 'fixture',
    };
    const login = await client.stampOtpLogin({
      verificationToken: 'fixture',
      publicKey,
      clientSignature: signature,
    });
    const signup = await client.stampCreateSubOrganization({
      subOrganizationName: 'fixture',
      rootQuorumThreshold: 1,
      rootUsers: [
        {
          userName: 'Immortalz player',
          userEmail: 'user@example.com',
          apiKeys: [],
          authenticators: [],
          oauthProviders: [],
        },
      ],
      wallet: { walletName: 'Immortalz identity', accounts: [SOLANA_ACCOUNT] },
      verificationToken: 'fixture',
      clientSignature: signature,
    });
    for (const [value, type] of [
      [init, 'ACTIVITY_TYPE_INIT_OTP_V3'],
      [verified, 'ACTIVITY_TYPE_VERIFY_OTP_V2'],
      [login, 'ACTIVITY_TYPE_OTP_LOGIN_V2'],
      [signup, 'ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8'],
    ] as const) {
      expect(value).toBeDefined();
      expect((JSON.parse(value!.body) as { type: string }).type).toBe(type);
      expect(value!.body).not.toContain('otpCode');
    }
    expect(
      (
        JSON.parse(signup!.body) as {
          parameters: { wallet: { accounts: unknown[] } };
        }
      ).parameters.wallet.accounts,
    ).toEqual([SOLANA_ACCOUNT]);
  });
});
