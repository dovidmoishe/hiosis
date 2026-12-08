import { StorageService } from './storage.service';
import { DatabaseService } from '../../lib/db/database.service';
import { LifecycleService } from '../lifecycle/lifecycle.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BroadcastService } from '../broadcast/broadcast.service';
import { CompetitionsService } from '../competitions/competitions.service';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { EligibilityService } from '../eligibility/eligibility.service';
import { WorkService, isolated } from './work.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  const work = app.get(WorkService);
  const eligibility = app.get(EligibilityService);
  const broadcast = app.get(BroadcastService);
  const storage = app.get(StorageService);
  const database = app.get(DatabaseService);
  const lifecycle = app.get(LifecycleService);
  const notifications = app.get(NotificationsService);
  let lastLifecycle = 0;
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
        await isolated('offers.expire', () => competitions.expireOffers());
        await isolated('registration.close', () =>
          competitions.closeDueRegistration(),
        );
        await isolated('broadcast.reconcile', () => broadcast.reconcile());
        lastExpiry = Date.now();
      }
      if (Date.now() - lastLifecycle > 3600000) {
        const bucket = Math.floor(Date.now() / 3600000);
        if (
          await isolated('lifecycle.enqueue', () =>
            database.db.transaction(async (tx) => {
              await work.enqueue(
                tx,
                'registry.sweep',
                `registry.sweep:${bucket}`,
                {},
              );
              await work.enqueue(
                tx,
                'media.purge',
                `media.purge:${bucket}`,
                {},
              );
            }),
          )
        )
          lastLifecycle = Date.now();
      }
      let ran = false;
      await isolated('work.run', async () => {
        ran = await work.runOne(`worker_${process.pid}`, {
          // Production delivery handlers are registered by their owning feature modules.
          'eligibility.recheck': (payload) =>
            eligibility.processFactsChange(payload),
          'broadcast.stop': (payload) => broadcast.stopJob(payload),
          'registry.sweep': () => lifecycle.sweep(),
          'media.purge': async () => {
            await storage.purgeExpiredAudit();
          },
          'system.noop': () => Promise.resolve(),
        });
      });
      if (!ran) {
        await isolated('notifications.reconcile', () =>
          notifications.reconcile(),
        );
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } finally {
    await app.close();
  }
}
void main().catch(() => {
  console.error('Worker stopped unexpectedly');
  process.exitCode = 1;
});
