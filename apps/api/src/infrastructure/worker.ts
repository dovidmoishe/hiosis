import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { WorkService } from './work.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  const work = app.get(WorkService);
  let stopping = false;
  process.once('SIGINT', () => {
    stopping = true;
  });
  process.once('SIGTERM', () => {
    stopping = true;
  });
  try {
    while (!stopping) {
      const ran = await work.runOne(`worker_${process.pid}`, {
        // Production delivery handlers are registered by their owning feature modules.
        'system.noop': () => Promise.resolve(),
      });
      if (!ran) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } finally {
    await app.close();
  }
}
void main().catch(() => {
  console.error('Worker stopped unexpectedly');
  process.exitCode = 1;
});
