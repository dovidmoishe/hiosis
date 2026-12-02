import {
  Module,
  Controller,
  Get,
  Post,
  Body,
  Query,
  Req,
  UseGuards,
  HttpCode,
} from '@nestjs/common';
import {
  IsUUID,
  IsIn,
  IsInt,
  Min,
  Max,
  IsString,
  IsOptional,
  MaxLength,
  IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';
import { DatabaseModule } from '../../lib/db/database.module';
import { AccessModule } from '../access/access.service';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { NotificationsService, EmailGateway } from './notifications.service';
class PageDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000)
  offset?: number;
}
class CommandDto {
  @IsIn(['read', 'preference', 'retry']) action!:
    'read' | 'preference' | 'retry';
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsIn(['in_app', 'email']) channel?: string;
  @IsOptional() @IsString() @MaxLength(80) type?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
@Controller('notifications')
@UseGuards(PrincipalGuard)
class NotificationsController {
  constructor(private readonly service: NotificationsService) {}
  @Get('inbox') inbox(@Req() r: PrincipalRequest, @Query() q: PageDto) {
    return this.service.inbox(principal(r), q.offset);
  }
  @Post('command') @HttpCode(200) command(
    @Req() r: PrincipalRequest,
    @Body() b: CommandDto,
  ) {
    return this.service.command(principal(r), b);
  }
}
@Module({
  imports: [DatabaseModule, AccessModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, EmailGateway, PrincipalGuard],
  exports: [NotificationsService, EmailGateway],
})
export class NotificationsModule {}
