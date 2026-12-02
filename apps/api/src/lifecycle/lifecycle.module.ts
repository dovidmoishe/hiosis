import {
  Module,
  Controller,
  Get,
  Post,
  Param,
  Body,
  Req,
  UseGuards,
  ParseUUIDPipe,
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
} from 'class-validator';
import { DatabaseModule } from '../../lib/db/database.module';
import { AccessModule } from '../access/access.service';
import { EligibilityModule } from '../eligibility/eligibility.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { LifecycleService } from './lifecycle.service';
class CommandDto {
  @IsUUID() teamId!: string;
  @IsIn(['respond', 'reactivate']) action!: 'respond' | 'reactivate';
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class PolicyDto {
  @IsUUID() gameId!: string;
  @IsInt() @Min(1) @Max(730) inactiveDays!: number;
  @IsInt() @Min(1) @Max(90) warningDays!: number;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
@Controller('lifecycle')
class LifecycleController {
  constructor(private readonly service: LifecycleService) {}
  @Get('history/:id') history(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.history(id);
  }
  @Get('team/:id') @UseGuards(PrincipalGuard) status(
    @Req() r: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.status(principal(r), id);
  }
  @Post('command') @HttpCode(200) @UseGuards(PrincipalGuard) command(
    @Req() r: PrincipalRequest,
    @Body() b: CommandDto,
  ) {
    return this.service.command(principal(r), b);
  }
  @Post('policy') @HttpCode(200) @UseGuards(PrincipalGuard) policy(
    @Req() r: PrincipalRequest,
    @Body() b: PolicyDto,
  ) {
    return this.service.configure(principal(r), b);
  }
}
@Module({
  imports: [DatabaseModule, AccessModule, EligibilityModule],
  controllers: [LifecycleController],
  providers: [LifecycleService, PrincipalGuard],
  exports: [LifecycleService],
})
export class LifecycleModule {}
