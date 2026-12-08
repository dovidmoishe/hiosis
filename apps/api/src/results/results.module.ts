import {
  Injectable,
  Module,
  OnApplicationBootstrap,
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
  IsInt,
  Min,
  Max,
  IsString,
  MinLength,
  MaxLength,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ValidateNested,
  IsOptional,
  IsIn,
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
import { ResultsService } from './results.service';
import { GameEventsController, GameSignatureGuard } from './game-events';
import { parseGameSources, seedGameSources } from './game-source';
import { DatabaseService } from '../../lib/db/database.service';

class ScoreDto {
  @IsUUID() participantId!: string;
  @IsInt() @Min(1) @Max(100) placement!: number;
  @IsOptional() @IsString() @Matches(/^\d{1,14}(\.\d{1,6})?$/) score?: string;
  @IsIn(['win', 'loss', 'placed', 'forfeit', 'disqualified']) outcome!: string;
}
class DraftDto {
  @IsUUID() matchId!: string;
  @IsInt() @Min(1) version!: number;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
  @IsString() @MinLength(8) @MaxLength(4000) observation!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ScoreDto)
  scores!: ScoreDto[];
}
class CommandDto {
  @IsUUID() resultId!: string;
  @IsInt() @Min(1) version!: number;
  @IsIn(['submit', 'reject', 'verify']) action!: 'submit' | 'reject' | 'verify';
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
@Controller('results')
@UseGuards(PrincipalGuard)
class ResultsController {
  constructor(private readonly service: ResultsService) {}
  @Get('work/:id') work(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.work(principal(r), id);
  }
  @Post('draft') @HttpCode(200) draft(
    @Req() r: PrincipalRequest,
    @Body() b: DraftDto,
  ) {
    return this.service.draft(principal(r), b);
  }
  @Post('command') @HttpCode(200) command(
    @Req() r: PrincipalRequest,
    @Body() b: CommandDto,
  ) {
    return this.service.command(principal(r), b);
  }
}
// GAME_RESULT_SOURCES is an optional bootstrap seed; the database is authoritative.
@Injectable()
class GameSourceSeed implements OnApplicationBootstrap {
  private readonly seeds = parseGameSources(process.env.GAME_RESULT_SOURCES);
  constructor(private readonly database: DatabaseService) {}
  onApplicationBootstrap() {
    return seedGameSources(this.database, this.seeds);
  }
}
@Module({
  imports: [DatabaseModule, AdminModule, AccessModule, EligibilityModule],
  controllers: [ResultsController, GameEventsController],
  providers: [
    ResultsService,
    PrincipalGuard,
    GameSignatureGuard,
    GameSourceSeed,
  ],
  exports: [ResultsService],
})
export class ResultsModule {}
