import { BroadcastService } from '../broadcast/broadcast.service';
import { CompetitionsService } from '../competitions/competitions.service';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { EligibilityService } from '../eligibility/eligibility.service';
import { WorkService } from './work.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  const work = app.get(WorkService);
  const eligibility = app.get(EligibilityService);
  const broadcast = app.get(BroadcastService);
  const competitions = app.get(CompetitionsService);
  let lastExpiry = 0;
  let stopping = false;
  process.once('SIGINT', () => {
    stopping = true;
  });
  process.once('SIGTERM', () => {
    stopping = true;
  });
  try {
    while (!stopping) {
      if (Date.now() - lastExpiry > 30000) {
        await competitions.expireOffers();
        await broadcast.reconcile();
        lastExpiry = Date.now();
      }
      const ran = await work.runOne(`worker_${process.pid}`, {
        // Production delivery handlers are registered by their owning feature modules.
        'eligibility.recheck': (payload) =>
          eligibility.processFactsChange(payload),
        'broadcast.stop': (payload) => broadcast.stopJob(payload),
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
