import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { appConfig } from '../lib/config';
import { configureHttp } from './common/http';

// Number of reverse-proxy hops whose X-Forwarded-For is trusted for client IPs.
function trustedProxies(value = process.env.TRUST_PROXY ?? '0') {
  if (!/^\d{1,2}$/.test(value))
    throw new Error('TRUST_PROXY must be a hop count from 0 to 99');
  return Number(value);
}

async function bootstrap() {
  const hops = trustedProxies();
  // Raw bodies let game hosts sign the exact bytes they send.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  if (hops) app.set('trust proxy', hops);
  configureHttp(app);
  const config = appConfig();
  await app.listen(
    config.port,
    config.environment === 'production' ? '0.0.0.0' : '127.0.0.1',
  );
}
void bootstrap();
