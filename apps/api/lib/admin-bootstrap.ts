import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { StaffService } from '../src/admin/staff.service';
async function main() {
  const [userId, reason, ...extra] = process.argv.slice(2);
  if (!userId || !reason || extra.length)
    throw new Error(
      'Usage: pnpm admin:bootstrap <existing-user-uuid> "reason"',
    );
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  try {
    await app.get(StaffService).bootstrap(userId, reason);
    process.stdout.write('Initial administrator provisioned and audited.\n');
  } finally {
    await app.close();
  }
}
void main().catch(() => {
  process.stderr.write(
    'Provisioning refused. Check the active verified account, registered passkey, reason and existing administration.\n',
  );
  process.exitCode = 1;
});
