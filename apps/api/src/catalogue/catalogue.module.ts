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
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { EligibilityModule } from '../eligibility/eligibility.module';
import { DatabaseModule } from '../../lib/db/database.module';
import { AccessModule } from '../access/access.service';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { PaginationPipe } from '../common/http';
import {
  CatalogueService,
  FORMATS,
  type TitleInput,
} from './catalogue.service';

class TitleDto implements TitleInput {
  @IsOptional() @IsUUID() id?: string;
  @ValidateIf((o: TitleDto) => o.id !== undefined)
  @IsInt()
  @Min(1)
  version?: number;
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsString()
  @MaxLength(80)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug!: string;
  @IsString() @MaxLength(500) description!: string;
  @IsOptional() @IsInt() @Min(1) @Max(720) inviteHours?: number;
  @IsOptional() @IsInt() @Min(1) @Max(168) transferHours?: number;
  @IsInt() @Min(1) @Max(100) rosterMin!: number;
  @IsInt() @Min(1) @Max(100) rosterMax!: number;
  @IsInt() @Min(1) @Max(100) lineupSize!: number;
  @IsInt() @Min(1) @Max(100) requiredActiveMembers!: number;
  @IsInt() @Min(0) @Max(99) substitutes!: number;
  @IsOptional() @IsInt() @Min(1) @Max(100000) activeTeamCapacity?:
    number | null;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @ArrayUnique()
  @IsIn(FORMATS, { each: true })
  formats!: string[];
  @IsIn(['draft', 'published']) publication!: 'draft' | 'published';
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class ArchiveDto {
  @IsUUID() id!: string;
  @IsInt() @Min(1) version!: number;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class SelectDto {
  @IsUUID() gameId!: string;
}
class HandleDto extends SelectDto {
  @IsString() @MinLength(1) @MaxLength(80) handle!: string;
  @IsInt() @Min(1) version!: number;
}
class QueueDto {
  @IsOptional() @IsUUID() organisationId?: string;
  @IsInt() @Min(0) @Max(1000000) offset!: number;
}
class ReviewDto {
  @IsUUID() profileId!: string;
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsUUID() organisationId?: string;
  @IsIn(['confirm', 'reject']) decision!: 'confirm' | 'reject';
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
@Controller('catalogue')
class CatalogueController {
  constructor(private readonly service: CatalogueService) {}
  @Get('titles') titles(@Query(new PaginationPipe()) p: { offset: number }) {
    return this.service.list(p.offset);
  }
  @Get('manage') @UseGuards(PrincipalGuard) manage(
    @Req() r: PrincipalRequest,
    @Query(new PaginationPipe()) p: { offset: number },
  ) {
    return this.service.list(p.offset, principal(r));
  }
  @Post('titles/save') @HttpCode(200) @UseGuards(PrincipalGuard) save(
    @Req() r: PrincipalRequest,
    @Body() b: TitleDto,
  ) {
    return this.service.saveTitle(principal(r), b);
  }
  @Post('titles/archive') @HttpCode(200) @UseGuards(PrincipalGuard) archive(
    @Req() r: PrincipalRequest,
    @Body() b: ArchiveDto,
  ) {
    return this.service.archive(principal(r), b.id, b.version, b.reason);
  }
  @Get('profiles/mine') @UseGuards(PrincipalGuard) mine(
    @Req() r: PrincipalRequest,
  ) {
    return this.service.mine(principal(r));
  }
  @Get('profiles/:id') @UseGuards(PrincipalGuard) detail(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new PaginationPipe()) p: { offset: number },
  ) {
    return this.service.detail(principal(r), id, p.offset);
  }
  @Post('profiles/select') @HttpCode(200) @UseGuards(PrincipalGuard) select(
    @Req() r: PrincipalRequest,
    @Body() b: SelectDto,
  ) {
    return this.service.select(principal(r), b.gameId);
  }
  @Post('profiles/handle') @HttpCode(200) @UseGuards(PrincipalGuard) handle(
    @Req() r: PrincipalRequest,
    @Body() b: HandleDto,
  ) {
    return this.service.handle(principal(r), b.gameId, b.handle, b.version);
  }
  @Get('review/scopes') @UseGuards(PrincipalGuard) scopes(
    @Req() r: PrincipalRequest,
  ) {
    return this.service.reviewScopes(principal(r));
  }
  @Post('review/queue') @HttpCode(200) @UseGuards(PrincipalGuard) queue(
    @Req() r: PrincipalRequest,
    @Body() b: QueueDto,
  ) {
    return this.service.queue(principal(r), b.offset, b.organisationId);
  }
  @Post('review/decision') @HttpCode(200) @UseGuards(PrincipalGuard) review(
    @Req() r: PrincipalRequest,
    @Body() b: ReviewDto,
  ) {
    return this.service.review(principal(r), b);
  }
}
@Module({
  imports: [DatabaseModule, AccessModule, EligibilityModule],
  controllers: [CatalogueController],
  providers: [CatalogueService, PrincipalGuard],
  exports: [CatalogueService],
})
export class CatalogueModule {}
