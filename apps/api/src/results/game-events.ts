import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  HttpCode,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import type { Request } from 'express';
import { DatabaseService } from '../../lib/db/database.service';
import { Public } from '../auth/public';
import { gameSource, verifySignature, type GameSource } from './game-source';
import { ResultsService } from './results.service';

// Game-agnostic finish: the host decides the winner slot. Scores and detail are
// recorded as reported; Hiosis does not interpret any title's rules.
export class GameFinish {
  @IsUUID() eventId!: string;
  @IsIn(['first', 'second', 'draw']) outcome!: 'first' | 'second' | 'draw';
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsUUID('all', { each: true })
  teams!: string[];
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsNumber({ maxDecimalPlaces: 6 }, { each: true })
  @Min(0, { each: true })
  @Max(99_999_999_999_999, { each: true })
  scores?: number[];
  @IsOptional() @IsObject() detail?: Record<string, unknown>;
}

type SignedRequest = RawBodyRequest<Request> & { gameSource?: GameSource };

@Injectable()
export class GameSignatureGuard implements CanActivate {
  constructor(private readonly database: DatabaseService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<SignedRequest>();
    const id = request.params.id;
    const source =
      typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)
        ? await gameSource(this.database.db, id)
        : undefined;
    if (
      !source ||
      !verifySignature(
        source.signingKey,
        request.header('x-game-timestamp'),
        request.header('x-game-signature'),
        request.rawBody,
      )
    )
      throw new UnauthorizedException('Invalid game signature');
    request.gameSource = source;
    return true;
  }
}

@Controller('matches')
@Public()
export class GameEventsController {
  constructor(private readonly results: ResultsService) {}
  @Post(':id/game-events/finish')
  @UseGuards(GameSignatureGuard)
  @HttpCode(200)
  finish(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: SignedRequest,
    @Body() event: GameFinish,
  ) {
    return this.results.gameFinish(id, event, request.gameSource!.publisherId);
  }
}
