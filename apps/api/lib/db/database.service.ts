import { Injectable, Logger } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { databaseConfig } from './config';
import * as schema from './schema';

@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool = new Pool(databaseConfig());
  readonly db = drizzle(this.pool, { schema });

  constructor() {
    // Do not log the connection URL, SQL parameters, or provider error payloads.
    this.pool.on('error', () =>
      this.logger.error('Database pool connection error'),
    );
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.pool.query('select 1');
    } catch {
      await this.pool.end();
      throw new Error(
        'Database connection failed; check server availability and database configuration',
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
