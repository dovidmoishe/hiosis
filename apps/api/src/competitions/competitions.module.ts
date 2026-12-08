import { MatchOpsModule } from '../match-ops/match-ops.module';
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
  IsString,
  IsUUID,
  IsOptional,
  IsInt,
  Min,
  Max,
  MinLength,
  MaxLength,
  IsIn,
  IsISO8601,
  IsObject,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayUnique,
  IsBoolean,
} from 'class-validator';
import { DatabaseModule } from '../../lib/db/database.module';
import { AccessModule } from '../access/access.service';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { EligibilityModule } from '../eligibility/eligibility.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { CompetitionsService } from './competitions.service';
class EventDto {
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsUUID() gameId!: string;
  @IsOptional() @IsUUID() organisationId?: string;
  @IsOptional() @IsUUID() seasonId?: string;
  @IsIn(['community', 'official', 'publisher']) category!:
    'community' | 'official' | 'publisher';
  @IsString() @MinLength(2) @MaxLength(100) name!: string;
  @IsString() @MinLength(8) @MaxLength(3000) description!: string;
  @IsInt() @Min(2) @Max(4096) capacity!: number;
  @IsISO8601() registrationOpensAt!: string;
  @IsISO8601() registrationClosesAt!: string;
  @IsISO8601() participantLockAt!: string;
  @IsISO8601() startsAt!: string;
  @IsUUID() policyId!: string;
  @IsIn(['single_elimination', 'placement_heats']) format!: string;
  @IsInt() @Min(1) @Max(100) rosterMin!: number;
  @IsInt() @Min(1) @Max(100) rosterMax!: number;
  @IsInt() @Min(1) @Max(100) lineupSize!: number;
  @IsObject() rules!: Record<string, unknown>;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class MarketSettingsDto {
  @IsUUID() id!: string;
  @IsBoolean() enabled!: boolean;
  @IsIn([48, 72]) leadHours!: number;
  @IsInt() @Min(1) @Max(2147483647) seed!: number;
  @IsInt() @Min(1) @Max(2147483647) budget!: number;
}
class TransitionDto {
  @IsUUID() id!: string;
  @IsInt() @Min(1) version!: number;
  @IsIn(['publish', 'open', 'close', 'adjust', 'lock', 'cancel', 'archive'])
  action!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
  @IsOptional() @IsInt() @Min(2) @Max(4096) capacity?: number;
  @IsOptional() @IsISO8601() closesAt?: string;
}
class ApplyDto {
  @IsUUID() id!: string;
  @IsUUID() teamId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  rosterUserIds!: string[];
  @IsOptional() @IsBoolean() late?: boolean;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(500) reason?: string;
}
class AdmissionDto {
  @IsUUID() id!: string;
  @IsOptional() @IsUUID() applicationId?: string;
  @IsOptional() @IsUUID() offerId?: string;
  @IsIn([
    'accept',
    'reject',
    'waitlist',
    'withdraw',
    'revoke',
    'offer',
    'offer_accept',
    'offer_decline',
  ])
  action!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class SeasonDto {
  @IsUUID() gameId!: string;
  @IsString() @MinLength(2) @MaxLength(100) name!: string;
  @IsISO8601() startsAt!: string;
  @IsISO8601() endsAt!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
@Controller('competitions')
class CompetitionsController {
  constructor(private readonly service: CompetitionsService) {}
  @Post('local-fixture') @HttpCode(200) @UseGuards(PrincipalGuard) localFixture(
    @Req() r: PrincipalRequest,
  ) {
    return this.service.prepareLanFixture(principal(r));
  }
  @Post('local-setup') @HttpCode(200) @UseGuards(PrincipalGuard) localSetup(
    @Req() r: PrincipalRequest,
  ) {
    return this.service.setupLanDuel(principal(r));
  }
  @Get('list') list() {
    return this.service.list();
  }
  @Get('public/:id') detail(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.detail(id);
  }
  @Get('manage/:id') @UseGuards(PrincipalGuard) manage(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.manage(principal(r), id);
  }
  @Post('market-settings')
  @HttpCode(200)
  @UseGuards(PrincipalGuard)
  marketSettings(@Req() r: PrincipalRequest, @Body() body: MarketSettingsDto) {
    return this.service.saveMarketSettings(principal(r), body);
  }
  @Get('workspace') @UseGuards(PrincipalGuard) workspace(
    @Req() r: PrincipalRequest,
  ) {
    return this.service.workspace(principal(r));
  }
  @Get('queue/:id') @UseGuards(PrincipalGuard) queue(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.queue(principal(r), id);
  }
  @Get('mine/:id') @UseGuards(PrincipalGuard) mine(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.queue(principal(r), id, true);
  }
  @Post('save') @HttpCode(200) @UseGuards(PrincipalGuard) save(
    @Req() r: PrincipalRequest,
    @Body() b: EventDto,
  ) {
    return this.service.save(principal(r), b);
  }
  @Post('transition') @HttpCode(200) @UseGuards(PrincipalGuard) transition(
    @Req() r: PrincipalRequest,
    @Body() b: TransitionDto,
  ) {
    return this.service.transition(principal(r), b);
  }
  @Post('apply') @HttpCode(200) @UseGuards(PrincipalGuard) apply(
    @Req() r: PrincipalRequest,
    @Body() b: ApplyDto,
  ) {
    return this.service.apply(principal(r), b);
  }
  @Post('admission') @HttpCode(200) @UseGuards(PrincipalGuard) admission(
    @Req() r: PrincipalRequest,
    @Body() b: AdmissionDto,
  ) {
    return this.service.admission(principal(r), b);
  }
  @Post('season') @HttpCode(200) @UseGuards(PrincipalGuard) season(
    @Req() r: PrincipalRequest,
    @Body() b: SeasonDto,
  ) {
    return this.service.season(principal(r), b);
  }
}
@Module({
  imports: [
    DatabaseModule,
    AccessModule,
    CatalogueModule,
    EligibilityModule,
    PublicModule,
    MatchOpsModule,
  ],
  controllers: [CompetitionsController],
  providers: [CompetitionsService, PrincipalGuard],
  exports: [CompetitionsService],
})
export class CompetitionsModule {}
