import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../lib/db/database.module';
import { WorkService } from './work.service';
import { StorageService } from './storage.service';
import { MediaController } from './media.controller';
import { PrincipalGuard } from '../common/principal';
import { OperationsController } from './operations.controller';
import { AccessModule } from '../access/access.service';

@Module({
  imports: [DatabaseModule, AccessModule],
  controllers: [MediaController, OperationsController],
  providers: [WorkService, StorageService, PrincipalGuard],
  exports: [WorkService, StorageService],
})
export class InfrastructureModule {}
