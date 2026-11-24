import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { DatabaseModule } from '../../lib/db/database.module';
import { AccessModule } from '../access/access.service';
import { InfrastructureModule } from '../infrastructure/infrastructure.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { EligibilityService } from './eligibility.service';

class ScopeDto {
  @IsUUID() gameId!: string;
  @IsOptional() @IsUUID() tournamentId?: string;
}
class PreviewDto extends ScopeDto {
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsUUID() policyId?: string;
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  rosterUserIds?: string[];
}
class PolicyDto extends ScopeDto {
  @IsInt() @Min(0) @Max(1000000) expectedRevision!: number;
  @IsObject() requirements!: Record<string, unknown>;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class CheckpointDto {
  @IsUUID() teamId!: string;
  @IsUUID() tournamentId!: string;
  @IsUUID() ruleVersionId!: string;
  @IsIn(['application', 'approval', 'roster_lock', 'competition_start'])
  checkpoint!: 'application' | 'approval' | 'roster_lock' | 'competition_start';
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  rosterUserIds?: string[];
}
class TournamentDto {
  @IsUUID() tournamentId!: string;
}
class ResolutionDto {
  @IsUUID() id!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
@Controller('eligibility')
class EligibilityController {
  constructor(private readonly service: EligibilityService) {}
  @Get('policies') policies(@Query() q: ScopeDto) {
    return this.service.policies(q.gameId);
  }
  @Get('qualifiers') qualifierOptions(@Query() q: ScopeDto) {
    return this.service.qualifierOptions(q.gameId);
  }
  @Get('workspace') @UseGuards(PrincipalGuard) workspace(
    @Req() r: PrincipalRequest,
  ) {
    return this.service.workspace(principal(r));
  }
  @Post('history') @HttpCode(200) @UseGuards(PrincipalGuard) history(
    @Req() r: PrincipalRequest,
    @Body() b: ScopeDto,
  ) {
    return this.service.policyHistory(principal(r), b.gameId, b.tournamentId);
  }
  @Post('policies') @HttpCode(200) @UseGuards(PrincipalGuard) publish(
    @Req() r: PrincipalRequest,
    @Body() b: PolicyDto,
  ) {
    return this.service.publish(principal(r), b);
  }
  @Post('preview') @HttpCode(200) @UseGuards(PrincipalGuard) preview(
    @Req() r: PrincipalRequest,
    @Body() b: PreviewDto,
  ) {
    return this.service.preview(principal(r), b);
  }
  @Post('evaluate') @HttpCode(200) @UseGuards(PrincipalGuard) evaluate(
    @Req() r: PrincipalRequest,
    @Body() b: PreviewDto,
  ) {
    return this.service.preview(principal(r), b, true);
  }
  @Post('checkpoint') @HttpCode(200) @UseGuards(PrincipalGuard) checkpoint(
    @Req() r: PrincipalRequest,
    @Body() b: CheckpointDto,
  ) {
    return this.service.checkpoint(principal(r), b);
  }
  @Post('cases') @HttpCode(200) @UseGuards(PrincipalGuard) cases(
    @Req() r: PrincipalRequest,
    @Body() b: TournamentDto,
  ) {
    return this.service.cases(principal(r), b.tournamentId);
  }
  @Post('resolve') @HttpCode(200) @UseGuards(PrincipalGuard) resolve(
    @Req() r: PrincipalRequest,
    @Body() b: ResolutionDto,
  ) {
    return this.service.resolve(principal(r), b.id, b.reason);
  }
}
@Module({
  imports: [DatabaseModule, AccessModule, InfrastructureModule],
  controllers: [EligibilityController],
  providers: [EligibilityService, PrincipalGuard],
  exports: [EligibilityService],
})
export class EligibilityModule {}
