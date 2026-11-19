import 'dotenv/config';
import { resolve } from 'node:path';

export interface AppConfig {
  environment: 'development' | 'test' | 'production';
  port: number;
  webOrigin: string;
  storageDriver: 'local' | 's3';
  storageDirectory: string;
  storageBucket?: string;
  storageRegion?: string;
  storageEndpoint?: string;
}

export function appConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const environment = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(environment))
    throw new Error('Invalid NODE_ENV');
  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Invalid PORT');
  const webOrigin =
    env.WEB_ORIGIN ??
    (environment === 'production' ? '' : 'http://localhost:3000');
  let origin: URL;
  try {
    origin = new URL(webOrigin);
  } catch {
    throw new Error('WEB_ORIGIN must be an absolute origin');
  }
  if (
    !['http:', 'https:'].includes(origin.protocol) ||
    origin.origin !== webOrigin ||
    origin.username ||
    origin.password
  )
    throw new Error('WEB_ORIGIN must contain only an HTTP(S) origin');
  if (environment === 'production' && origin.protocol !== 'https:')
    throw new Error('Production WEB_ORIGIN requires HTTPS');
  const storageDriver =
    env.STORAGE_DRIVER ?? (environment === 'production' ? '' : 'local');
  if (!['local', 's3'].includes(storageDriver))
    throw new Error('STORAGE_DRIVER must be local or s3');
  if (environment === 'production' && storageDriver !== 's3')
    throw new Error('Production requires private S3 storage');
  if (storageDriver === 's3' && (!env.STORAGE_BUCKET || !env.STORAGE_REGION))
    throw new Error('S3 storage requires STORAGE_BUCKET and STORAGE_REGION');
  if (env.STORAGE_ENDPOINT) {
    let endpoint: URL;
    try {
      endpoint = new URL(env.STORAGE_ENDPOINT);
    } catch {
      throw new Error('Invalid STORAGE_ENDPOINT');
    }
    if (
      !['http:', 'https:'].includes(endpoint.protocol) ||
      endpoint.username ||
      endpoint.password ||
      (environment === 'production' && endpoint.protocol !== 'https:')
    )
      throw new Error('Invalid storage endpoint protocol/credentials');
  }
  return {
    environment: environment as AppConfig['environment'],
    port,
    webOrigin,
    storageDriver: storageDriver as AppConfig['storageDriver'],
    storageDirectory: resolve(env.STORAGE_DIRECTORY ?? '../../.local/media'),
    storageBucket: env.STORAGE_BUCKET,
    storageRegion: env.STORAGE_REGION,
    storageEndpoint: env.STORAGE_ENDPOINT,
  };
}
