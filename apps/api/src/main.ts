import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { appConfig } from '../lib/config';
import { configureHttp } from './common/http';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureHttp(app);
  const config = appConfig();
  await app.listen(
    config.port,
    config.environment === 'production' ? '0.0.0.0' : '127.0.0.1',
  );
}
void bootstrap();
