import { appConfig } from '../../lib/config';

export function authConfig(env: NodeJS.ProcessEnv = process.env) {
  const values = [
    env.TURNKEY_ORGANIZATION_ID,
    env.TURNKEY_API_PUBLIC_KEY,
    env.TURNKEY_API_PRIVATE_KEY,
  ];
  const configured = values.every(Boolean);
  if (values.some(Boolean) && !configured)
    throw new Error('Turnkey requires organisation ID and both API key values');
  if (
    configured &&
    (!/^[0-9a-f-]{36}$/i.test(values[0]!) ||
      !/^(02|03)[0-9a-f]{64}$/i.test(values[1]!) ||
      !/^[0-9a-f]{64}$/i.test(values[2]!))
  ) {
    throw new Error('Invalid Turnkey configuration');
  }
  const origin = new URL(appConfig(env).webOrigin);
  return {
    enabled: configured,
    organisationId: values[0] ?? '',
    publicKey: values[1] ?? '',
    privateKey: values[2] ?? '',
    rpId: origin.hostname,
    sessionSeconds: 900,
    chain: 'solana',
    network: env.NODE_ENV === 'production' ? 'mainnet' : 'devnet',
  } as const;
}
