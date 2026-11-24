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
  SetMetadata,
} from '@nestjs/common';
import {
  IsUUID,
  IsString,
  MinLength,
  MaxLength,
  IsInt,
  Min,
  IsIn,
} from 'class-validator';
import type { Request } from 'express';
import { DatabaseModule } from '../../lib/db/database.module';
import { AdminModule } from '../admin/admin.module';
import { AccessModule } from '../access/access.service';
import { InfrastructureModule } from '../infrastructure/infrastructure.module';
import {
  PrincipalGuard,
  principal,
  type PrincipalRequest,
} from '../common/principal';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { BroadcastService } from './broadcast.service';
import { LivekitGateway } from './livekit.gateway';
class BeginDto {
  @IsUUID() matchId!: string;
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
class TokenDto {
  @IsUUID() sessionId!: string;
}
class ViewerDto {
  @IsUUID() matchId!: string;
}
class CommandDto extends TokenDto {
  @IsInt() @Min(1) version!: number;
  @IsIn(['live', 'heartbeat', 'interrupted', 'end', 'takedown']) action!:
    'live' | 'heartbeat' | 'interrupted' | 'end' | 'takedown';
  @IsString() @MinLength(8) @MaxLength(500) reason!: string;
}
@Controller('broadcast')
class BroadcastController {
  constructor(
    private readonly service: BroadcastService,
    private readonly auth: AuthService,
  ) {}
  @Get('status/:id') status(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.status(id);
  }
  @Post('playback') @HttpCode(200) playback(
    @Body() b: ViewerDto,
    @Req() r: Request,
  ) {
    return this.limitedPlayback(b.matchId, r.ip ?? 'unknown');
  }
  private async limitedPlayback(matchId: string, ip: string) {
    await this.auth.limit(`broadcast:playback:${ip}`, 600, 60);
    return this.service.playback(matchId);
  }
  @Post('begin') @HttpCode(200) @UseGuards(PrincipalGuard) begin(
    @Req() r: PrincipalRequest,
    @Body() b: BeginDto,
  ) {
    return this.service.begin(principal(r), b);
  }
  @Post('credentials') @HttpCode(200) @UseGuards(PrincipalGuard) credentials(
    @Req() r: PrincipalRequest,
    @Body() b: TokenDto,
  ) {
    return this.service.credentials(principal(r), b.sessionId);
  }
  @Post('command') @HttpCode(200) @UseGuards(PrincipalGuard) command(
    @Req() r: PrincipalRequest,
    @Body() b: CommandDto,
  ) {
    return this.service.command(principal(r), b);
  }
  @Post('webhook') @SetMetadata('livekitWebhook', true) @HttpCode(200) webhook(
    @Req() r: Request,
  ) {
    return this.service.webhook(r.body as Buffer, r.header('authorization'));
  }
}
@Module({
  imports: [
    DatabaseModule,
    AdminModule,
    AccessModule,
    InfrastructureModule,
    AuthModule,
  ],
  controllers: [BroadcastController],
  providers: [BroadcastService, LivekitGateway, PrincipalGuard],
  exports: [BroadcastService],
})
export class BroadcastModule {}
