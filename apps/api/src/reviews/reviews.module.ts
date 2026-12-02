import { ResultsModule } from '../results/results.module';
import {
  Module,
  Controller,
  Post,
  Get,
  Body,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
  HttpCode,
} from '@nestjs/common';
import {
  IsBoolean,
  IsUUID,
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
  IsInt,
  Min,
  Max,
  IsIn,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ValidateNested,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { DatabaseModule } from '../../lib/db/database.module';
import { AdminModule } from '../admin/admin.module';
import { AccessModule } from '../access/access.service';
import { EligibilityModule } from '../eligibility/eligibility.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { ReviewsService } from './reviews.service';
class AppealDto {
  @IsUUID() matchId!: string;
  @IsOptional() @IsUUID() teamId?: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class ClaimDto {
  @IsUUID() id!: string;
  @IsInt() @Min(1) version!: number;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class DiscardDto extends ClaimDto {
  @IsUUID() resultId!: string;
}
class ApplyDto extends ClaimDto {
  @Matches(/^[a-f0-9]{64}$/) fingerprint!: string;
  @IsUUID() resultId!: string;
  @IsBoolean() replayDownstream!: boolean;
}
class RuleDto extends ClaimDto {
  @Matches(/^[a-f0-9]{64}$/) fingerprint!: string;
  @IsIn(['uphold', 'escalate', 'correction_required']) decision!:
    'uphold' | 'escalate' | 'correction_required';
}
class ScoreDto {
  @IsUUID() participantId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) placement?: number;
  @IsOptional() @IsString() @Matches(/^\d{1,14}(\.\d{1,6})?$/) score?: string;
  @IsOptional() @IsString() @Matches(/^\d{1,14}(\.\d{1,6})?$/) points?: string;
  @IsIn([
    'win',
    'loss',
    'draw',
    'placed',
    'forfeit',
    'disqualified',
    'cancelled',
  ])
  outcome!: string;
}
class DraftDto extends ClaimDto {
  @IsUUID() sourceResultId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ScoreDto)
  scores!: ScoreDto[];
  @IsString() @MinLength(8) @MaxLength(4000) observation!: string;
}
@Controller('reviews')
class ReviewsController {
  constructor(private readonly service: ReviewsService) {}
  @Get('match/:id') @UseGuards(PrincipalGuard) list(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.list(principal(r), id);
  }
  @Get('work/:id') @UseGuards(PrincipalGuard) work(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.work(principal(r), id);
  }
  @Get('impact/:id') @UseGuards(PrincipalGuard) preview(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.preview(principal(r), id);
  }
  @Post('appeal') @HttpCode(200) @UseGuards(PrincipalGuard) appeal(
    @Req() r: PrincipalRequest,
    @Body() b: AppealDto,
  ) {
    return this.service.appeal(principal(r), b);
  }
  @Post('claim') @HttpCode(200) @UseGuards(PrincipalGuard) claim(
    @Req() r: PrincipalRequest,
    @Body() b: ClaimDto,
  ) {
    return this.service.claim(principal(r), b);
  }
  @Post('apply') @HttpCode(200) @UseGuards(PrincipalGuard) apply(
    @Req() r: PrincipalRequest,
    @Body() b: ApplyDto,
  ) {
    return this.service.applyCorrection(principal(r), b);
  }
  @Post('discard') @HttpCode(200) @UseGuards(PrincipalGuard) discard(
    @Req() r: PrincipalRequest,
    @Body() b: DiscardDto,
  ) {
    return this.service.discard(principal(r), b);
  }
  @Post('rule') @HttpCode(200) @UseGuards(PrincipalGuard) rule(
    @Req() r: PrincipalRequest,
    @Body() b: RuleDto,
  ) {
    return this.service.rule(principal(r), b);
  }
  @Post('draft') @HttpCode(200) @UseGuards(PrincipalGuard) draft(
    @Req() r: PrincipalRequest,
    @Body() b: DraftDto,
  ) {
    return this.service.draftCorrection(principal(r), b);
  }
}
@Module({
  imports: [
    DatabaseModule,
    AdminModule,
    AccessModule,
    EligibilityModule,
    ResultsModule,
  ],
  controllers: [ReviewsController],
  providers: [ReviewsService, PrincipalGuard],
})
export class ReviewsModule {}
