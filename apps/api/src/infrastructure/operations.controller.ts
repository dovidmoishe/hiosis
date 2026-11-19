import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { desc } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';
import { backgroundJobs } from '../../lib/db/schema';
import { PaginationPipe } from '../common/http';
import {
  PrincipalGuard,
  principal,
  requireCapability,
} from '../common/principal';
import type { PrincipalRequest } from '../common/principal';

@Controller('operations')
@UseGuards(PrincipalGuard)
export class OperationsController {
  constructor(private readonly database: DatabaseService) {}
  @Get('jobs')
  async jobs(
    @Req() request: PrincipalRequest,
    @Query(new PaginationPipe()) page: { limit: number; offset: number },
  ) {
    requireCapability(principal(request), 'operations:read');
    const items = await this.database.db
      .select({
        id: backgroundJobs.id,
        type: backgroundJobs.type,
        state: backgroundJobs.state,
        attempts: backgroundJobs.attempts,
        maxAttempts: backgroundJobs.maxAttempts,
        runAfter: backgroundJobs.runAfter,
        lastErrorCode: backgroundJobs.lastErrorCode,
      })
      .from(backgroundJobs)
      .orderBy(desc(backgroundJobs.createdAt), desc(backgroundJobs.id))
      .limit(page.limit)
      .offset(page.offset);
    return { items, limit: page.limit, offset: page.offset };
  }
}
