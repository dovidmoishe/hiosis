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
  IsEmail,
  IsObject,
  IsUUID,
  IsString,
  MinLength,
  MaxLength,
  IsIn,
  ValidateIf,
} from 'class-validator';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { DatabaseModule } from '../../lib/db/database.module';
import { AccessModule } from '../access/access.service';
import { AuthModule } from '../auth/auth.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { PaginationPipe } from '../common/http';
import { AdminService } from './admin.service';
import { GovernanceService } from './governance.service';
import { StaffService, type GrantInput } from './staff.service';

class GovernanceDto {
  @IsString() @MaxLength(80) action!: string;
  @ValidateIf((o: GovernanceDto) => o.id !== undefined) @IsUUID() id?: string;
  @ValidateIf((o: GovernanceDto) => o.userId !== undefined)
  @IsUUID()
  userId?: string;
  @ValidateIf((o: GovernanceDto) => o.gameId !== undefined)
  @IsUUID()
  gameId?: string;
  @ValidateIf((o: GovernanceDto) => o.name !== undefined)
  @IsString()
  @MaxLength(80)
  name?: string;
  @ValidateIf((o: GovernanceDto) => o.slug !== undefined)
  @IsString()
  @MaxLength(80)
  slug?: string;
  @ValidateIf((o: GovernanceDto) => o.scope !== undefined)
  @IsIn(['team', 'tournament', 'organisation'])
  scope?: 'team' | 'tournament' | 'organisation';
  @ValidateIf((o: GovernanceDto) => o.capability !== undefined)
  @IsString()
  @MaxLength(80)
  capability?: string;
  @ValidateIf((o: GovernanceDto) => o.decision !== undefined)
  @IsIn(['approve', 'reject'])
  decision?: 'approve' | 'reject';
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class PeopleDto {
  @IsIn(['organisation', 'tournament']) scope!: 'organisation' | 'tournament';
  @IsUUID() id!: string;
  @IsEmail() @MaxLength(254) email!: string;
}
class ResourceCheckDto {
  @IsIn(['team', 'tournament', 'organisation', 'match']) scope!:
    'team' | 'tournament' | 'organisation' | 'match';
  @IsUUID() id!: string;
  @IsString() @MaxLength(80) capability!: string;
}
@Controller('governance')
class GovernanceController {
  constructor(private readonly service: GovernanceService) {}
  @Get('public/organisations') publicList() {
    return this.service.publicOrganisations();
  }
  @Post('people') @HttpCode(200) @UseGuards(PrincipalGuard) people(
    @Req() req: PrincipalRequest,
    @Body() body: PeopleDto,
  ) {
    return this.service.people(
      principal(req),
      { type: body.scope, id: body.id },
      body.email,
    );
  }
  @Get('workspace') @UseGuards(PrincipalGuard) workspace(
    @Req() req: PrincipalRequest,
  ) {
    return this.service.workspace(principal(req));
  }
  @Get('platform') @UseGuards(PrincipalGuard) platform(
    @Req() req: PrincipalRequest,
  ) {
    return this.service.workspace(principal(req), true);
  }
  @Post('command') @HttpCode(200) @UseGuards(PrincipalGuard) command(
    @Req() req: PrincipalRequest,
    @Body() body: GovernanceDto,
  ) {
    return this.service.command(principal(req), body);
  }
  @Post('check') @HttpCode(200) @UseGuards(PrincipalGuard) check(
    @Req() req: PrincipalRequest,
    @Body() b: ResourceCheckDto,
  ) {
    return b.scope === 'match'
      ? this.service.matchPermission(principal(req), b.id, b.capability)
      : this.service.check(
          principal(req),
          { type: b.scope, id: b.id },
          b.capability,
        );
  }
}
class VerifyStaffDto {
  @IsUUID() challengeId!: string;
  @IsObject() response!: AuthenticationResponseJSON;
}

class GrantDto implements GrantInput {
  @IsUUID() userId!: string;
  @IsString() @MaxLength(80) capability!: string;
  @IsIn(['platform', 'team', 'tournament', 'organisation'])
  scope!: GrantInput['scope'];
  @ValidateIf((o: GrantDto) => o.scopeId !== undefined)
  @IsUUID()
  scopeId?: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class RevokeDto {
  @IsUUID() grantId!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class SearchDto {
  @IsString() @MinLength(2) @MaxLength(80) query!: string;
}
@Controller('admin')
@UseGuards(PrincipalGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly staffService: StaffService,
  ) {}
  @Post('staff/search') @HttpCode(200) search(
    @Req() req: PrincipalRequest,
    @Body() body: SearchDto,
  ) {
    return this.staffService.search(principal(req), body.query);
  }
  @Post('staff/grant') @HttpCode(200) grant(
    @Req() req: PrincipalRequest,
    @Body() body: GrantDto,
  ) {
    return this.staffService.grant(
      principal(req),
      body,
      (req as PrincipalRequest & { requestId: string }).requestId,
    );
  }
  @Post('staff/revoke') @HttpCode(200) revoke(
    @Req() req: PrincipalRequest,
    @Body() body: RevokeDto,
  ) {
    return this.staffService.revoke(
      principal(req),
      body.grantId,
      body.reason,
      (req as PrincipalRequest & { requestId: string }).requestId,
    );
  }
  @Get('access') access(@Req() request: PrincipalRequest) {
    return this.admin.accessState(principal(request));
  }
  @Post('verify/options') @HttpCode(200) options(
    @Req() request: PrincipalRequest,
  ) {
    return this.admin.challenge(principal(request));
  }
  @Post('verify') @HttpCode(200) verify(
    @Req() request: PrincipalRequest,
    @Body() body: VerifyStaffDto,
  ) {
    return this.admin.verify(
      principal(request),
      body.challengeId,
      body.response,
      (request as PrincipalRequest & { requestId: string }).requestId,
    );
  }
  @Get('overview') overview(@Req() request: PrincipalRequest) {
    return this.admin.overview(principal(request));
  }
  @Get('staff') staff(
    @Req() request: PrincipalRequest,
    @Query(new PaginationPipe()) page: { limit: number; offset: number },
  ) {
    return this.admin.staff(principal(request), page);
  }
  @Get('chat-reports') chatReports(
    @Req() request: PrincipalRequest,
    @Query(new PaginationPipe()) page: { limit: number; offset: number },
  ) {
    return this.admin.chatReports(principal(request), page);
  }
  @Get('activity') activity(
    @Req() request: PrincipalRequest,
    @Query(new PaginationPipe()) page: { limit: number; offset: number },
  ) {
    return this.admin.activity(principal(request), page);
  }
}

@Module({
  imports: [DatabaseModule, AccessModule, AuthModule],
  controllers: [AdminController, GovernanceController],
  exports: [GovernanceService],
  providers: [AdminService, StaffService, GovernanceService, PrincipalGuard],
})
export class AdminModule {}
