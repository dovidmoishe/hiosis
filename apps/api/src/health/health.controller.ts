import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';

@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}
  @Get('live')
  live() {
    return {
      status: 'ok',
      service: 'immortalz-api',
      timestamp: new Date().toISOString(),
    };
  }
  @Get('ready')
  async ready() {
    try {
      await this.database.db.execute(sql`select 1`);
    } catch {
      throw new ServiceUnavailableException();
    }
    return { status: 'ready', timestamp: new Date().toISOString() };
  }
}
