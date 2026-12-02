import {
  Module,
  Controller,
  Get,
  Post,
  Body,
  Param,
  Req,
  UseGuards,
  HttpCode,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  IsUUID,
  IsIn,
  IsString,
  IsOptional,
  MinLength,
  MaxLength,
} from 'class-validator';
import { DatabaseModule } from '../../lib/db/database.module';
import { AccessModule } from '../access/access.service';
import { EligibilityModule } from '../eligibility/eligibility.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { RecordsService } from './records.service';
class CommandDto {
  @IsUUID() tournamentId!: string;
  @IsIn(['approve_issuer', 'issue']) action!: 'approve_issuer' | 'issue';
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsString() @MaxLength(80) type?: string;
}
@Controller('records')
@UseGuards(PrincipalGuard)
class RecordsController {
  constructor(private readonly service: RecordsService) {}
  @Get('work/:id') work(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.work(principal(r), id);
  }
  @Post('command') @HttpCode(200) command(
    @Req() r: PrincipalRequest,
    @Body() b: CommandDto,
  ) {
    return this.service.command(principal(r), b);
  }
}
@Module({
  imports: [DatabaseModule, AccessModule, EligibilityModule],
  controllers: [RecordsController],
  providers: [RecordsService, PrincipalGuard],
})
export class RecordsModule {}
