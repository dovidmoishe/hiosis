import { TeamChatController, TeamChatService } from './team-chat';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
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
import { CatalogueModule } from '../catalogue/catalogue.module';
import { EligibilityModule } from '../eligibility/eligibility.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { TeamsService, type TeamCommand } from './teams.service';

class SearchDto {
  @IsOptional() @IsUUID() gameId?: string;
  @IsOptional() @IsString() @MaxLength(80) query?: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(1000000) offset = 0;
}
class TeamCreateDto {
  @IsUUID() gameId!: string;
  @IsString() @MinLength(2) @MaxLength(80) name!: string;
}
class CommandDto implements TeamCommand {
  @IsIn([
    'rename',
    'invite',
    'invite_accept',
    'invite_reject',
    'invite_cancel',
    'request',
    'request_approve',
    'request_reject',
    'request_withdraw',
    'remove',
    'leave',
    'disband',
    'transfer_propose',
    'transfer_accept',
    'transfer_reject',
    'transfer_cancel',
  ])
  action!: string;
  @IsUUID() teamId!: string;
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(500) reason?: string;
}
class EventDto {
  @IsUUID() tournamentId!: string;
}
class SubstitutionDto {
  @IsUUID() entryId!: string;
  @IsUUID() outUserId!: string;
  @IsUUID() inUserId!: string;
  @IsInt() @Min(1) revision!: number;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
@Controller('teams')
class TeamsController {
  constructor(private readonly teams: TeamsService) {}
  @Get('discover') discover(@Query() q: SearchDto) {
    return this.teams.discover(q);
  }
  @Get('public/:id') publicProfile(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() q: SearchDto,
  ) {
    return this.teams.publicProfile(id, q.offset);
  }
  @Get('workspace') @UseGuards(PrincipalGuard) workspace(
    @Req() r: PrincipalRequest,
  ) {
    return this.teams.workspace(principal(r));
  }
  @Get('detail/:id') @UseGuards(PrincipalGuard) detail(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.teams.detail(principal(r), id);
  }
  @Post('create') @HttpCode(200) @UseGuards(PrincipalGuard) create(
    @Req() r: PrincipalRequest,
    @Body() b: TeamCreateDto,
  ) {
    return this.teams.create(principal(r), b.gameId, b.name);
  }
  @Post('command') @HttpCode(200) @UseGuards(PrincipalGuard) command(
    @Req() r: PrincipalRequest,
    @Body() b: CommandDto,
  ) {
    return this.teams.command(principal(r), b);
  }
  @Post('staff-rosters') @HttpCode(200) @UseGuards(PrincipalGuard) rosters(
    @Req() r: PrincipalRequest,
    @Body() b: EventDto,
  ) {
    return this.teams.staffRosters(principal(r), b.tournamentId);
  }
  @Post('substitute') @HttpCode(200) @UseGuards(PrincipalGuard) substitute(
    @Req() r: PrincipalRequest,
    @Body() b: SubstitutionDto,
  ) {
    return this.teams.substitute(principal(r), b);
  }
}
@Module({
  imports: [DatabaseModule, AccessModule, CatalogueModule, EligibilityModule],
  controllers: [TeamsController, TeamChatController],
  providers: [TeamChatService, TeamsService, PrincipalGuard],
  exports: [TeamsService],
})
export class TeamsModule {}
