import { PublicModule } from '../public/public.module';
import {
  Module,
  Controller,
  Get,
  Post,
  Body,
  Param,
  ParseUUIDPipe,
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
  MinLength,
  MaxLength,
  IsArray,
  ArrayMaxSize,
  ArrayUnique,
  IsOptional,
  IsISO8601,
} from 'class-validator';
import { DatabaseModule } from '../../lib/db/database.module';
import { AccessModule } from '../access/access.service';
import { EligibilityModule } from '../eligibility/eligibility.module';
import { AdminModule } from '../admin/admin.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { MatchOpsService } from './match-ops.service';
class DraftDto {
  @IsUUID() tournamentId!: string;
  @IsIn(['random', 'seeded', 'manual']) method!: string;
  @IsArray()
  @ArrayMaxSize(4096)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  order!: string[];
  @IsInt() @Min(0) revision!: number;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class ReplacementDto extends DraftDto {
  @IsUUID() replaceDrawId!: string;
}
class PublishDto {
  @IsUUID() tournamentId!: string;
  @IsUUID() drawId!: string;
  @IsInt() @Min(1) revision!: number;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class ScheduleDto {
  @IsUUID() matchId!: string;
  @IsInt() @Min(1) version!: number;
  @IsISO8601() startsAt!: string;
  @IsInt() @Min(1) @Max(1440) durationMinutes!: number;
  @IsInt() @Min(0) @Max(120) preparationMinutes!: number;
  @IsString() @MaxLength(80) resource!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class CommandDto {
  @IsUUID() matchId!: string;
  @IsInt() @Min(1) version!: number;
  @IsIn([
    'details',
    'attendance',
    'start',
    'end',
    'interrupt',
    'no_show',
    'forfeit',
    'cancel',
  ])
  action!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
  @IsOptional() @IsUUID() participantId?: string;
  @IsOptional() @IsIn(['present', 'absent', 'excused']) attendance?: string;
  @IsOptional() @IsString() @MaxLength(3000) room?: string;
  @IsOptional() @IsString() @MaxLength(3000) notes?: string;
}
@Controller('operations')
class OperationsController {
  constructor(private readonly service: MatchOpsService) {}
  @Get('public/:id') publicSchedule(
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.publicSchedule(id);
  }
  @Get('draws/:id') @UseGuards(PrincipalGuard) draws(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.draws(principal(r), id);
  }
  @Get('match/:id') @UseGuards(PrincipalGuard) match(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.matchDetail(principal(r), id);
  }
  @Get('mine') @UseGuards(PrincipalGuard) mine(@Req() r: PrincipalRequest) {
    return this.service.mine(principal(r));
  }
  @Post('draft') @HttpCode(200) @UseGuards(PrincipalGuard) draft(
    @Req() r: PrincipalRequest,
    @Body() b: DraftDto,
  ) {
    return this.service.draft(principal(r), b);
  }
  @Post('rebalance') @HttpCode(200) @UseGuards(PrincipalGuard) rebalance(
    @Req() r: PrincipalRequest,
    @Body() b: ReplacementDto,
  ) {
    return this.service.draft(principal(r), b);
  }
  @Post('publish') @HttpCode(200) @UseGuards(PrincipalGuard) publish(
    @Req() r: PrincipalRequest,
    @Body() b: PublishDto,
  ) {
    return this.service.publish(principal(r), b);
  }
  @Post('schedule') @HttpCode(200) @UseGuards(PrincipalGuard) schedule(
    @Req() r: PrincipalRequest,
    @Body() b: ScheduleDto,
  ) {
    return this.service.schedule(principal(r), b);
  }
  @Post('command') @HttpCode(200) @UseGuards(PrincipalGuard) command(
    @Req() r: PrincipalRequest,
    @Body() b: CommandDto,
  ) {
    return this.service.command(principal(r), b);
  }
}
@Module({
  imports: [
    DatabaseModule,
    AccessModule,
    EligibilityModule,
    AdminModule,
    PublicModule,
  ],
  exports: [MatchOpsService],
  controllers: [OperationsController],
  providers: [MatchOpsService, PrincipalGuard],
})
export class MatchOpsModule {}
