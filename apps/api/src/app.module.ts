import { MarketsModule } from './markets/markets.module';
import { RecordsModule } from './records/records.module';
import { LifecycleModule } from './lifecycle/lifecycle.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ResultsModule } from './results/results.module';
import { PublicModule } from './public/public.module';
import { BroadcastModule } from './broadcast/broadcast.module';
import { ReviewsModule } from './reviews/reviews.module';
import { MatchOpsModule } from './match-ops/match-ops.module';
import { CompetitionsModule } from './competitions/competitions.module';
import { WaitlistModule } from './waitlist/waitlist.module';
import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from '../lib/db/database.module';
import { HealthController } from './health/health.controller';
import { InfrastructureModule } from './infrastructure/infrastructure.module';
import { AuthModule } from './auth/auth.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { TeamsModule } from './teams/teams.module';
import { AdminModule } from './admin/admin.module';

@Module({
  imports: [
    DatabaseModule,
    InfrastructureModule,
    AuthModule,
    AdminModule,
    CatalogueModule,
    TeamsModule,
    CompetitionsModule,
    WaitlistModule,
    MatchOpsModule,
    MarketsModule,
    BroadcastModule,
    PublicModule,
    ReviewsModule,
    ResultsModule,
    RecordsModule,
    LifecycleModule,
    NotificationsModule,
  ],
  controllers: [AppController, HealthController],
  providers: [AppService],
})
export class AppModule {}
