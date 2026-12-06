import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsUUID, Matches } from 'class-validator';
import { DatabaseModule } from '../../lib/db/database.module';
import {
  principal,
  PrincipalGuard,
  type PrincipalRequest,
} from '../common/principal';
import { MarketsService } from './markets.service';
class WalletDto {
  @IsUUID() walletAccountId!: string;
}
class QuoteDto {
  @IsIn(['yes', 'no']) side!: 'yes' | 'no';
  @IsIn(['buy', 'sell']) direction!: 'buy' | 'sell';
  @Matches(/^[1-9]\d{0,19}$/) gross!: string;
}
class TradeDto extends QuoteDto {
  @IsUUID() walletAccountId!: string;
  @Matches(/^\d{1,20}$/) limit!: string;
  @Matches(/^\d{1,12}$/) expiry!: string;
}
@Controller('matches/:id/market')
class MarketsController {
  constructor(private readonly markets: MarketsService) {}
  @Get() read(@Param('id', ParseUUIDPipe) id: string) {
    return this.markets.inspect(id);
  }
  @Get('quote') quote(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: QuoteDto,
  ) {
    return this.markets.tradeQuote(id, { ...q, gross: BigInt(q.gross) });
  }
  @Post('teams/:team/wallet') @UseGuards(PrincipalGuard) wallet(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('team', ParseUUIDPipe) team: string,
    @Body() b: WalletDto,
    @Req() r: PrincipalRequest,
  ) {
    return this.markets.selectWallet(
      id,
      team,
      b.walletAccountId,
      principal(r).userId,
    );
  }
  @Post('position') @UseGuards(PrincipalGuard) position(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: WalletDto,
    @Req() r: PrincipalRequest,
  ) {
    return this.markets.position(id, principal(r).userId, b.walletAccountId);
  }
  @Post('claim') @UseGuards(PrincipalGuard) claim(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: WalletDto,
    @Req() r: PrincipalRequest,
  ) {
    return this.markets.claim(id, principal(r).userId, b.walletAccountId);
  }
  @Post('team-claim') @UseGuards(PrincipalGuard) teamClaim(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: WalletDto,
    @Req() r: PrincipalRequest,
  ) {
    return this.markets.claim(id, principal(r).userId, b.walletAccountId, true);
  }
  @Post('transaction') @UseGuards(PrincipalGuard) prepare(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: TradeDto,
    @Req() r: PrincipalRequest,
  ) {
    return this.markets.prepare(
      id,
      principal(r).userId,
      b.walletAccountId,
      { direction: b.direction, side: b.side, gross: BigInt(b.gross) },
      BigInt(b.limit),
      BigInt(b.expiry),
    );
  }
}
@Module({
  imports: [DatabaseModule],
  controllers: [MarketsController],
  providers: [MarketsService, PrincipalGuard],
})
export class MarketsModule {}
