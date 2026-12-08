import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { createHash, timingSafeEqual } from 'node:crypto';
import { gameSource } from './game-source';
import { ResultsService } from './results.service';

export class GameFinish {
  @IsUUID() eventId!: string;
  @IsIn(['first', 'second', 'draw']) outcome!: 'first' | 'second' | 'draw';
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsUUID('all', { each: true })
  teams!: string[];
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(2, { each: true })
  stocks!: number[];
}

@Controller('matches')
export class GameEventsController {
  constructor(private readonly results: ResultsService) {}
  @Post(':id/game-events/finish')
  @HttpCode(200)
  finish(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-game-key') key: string | undefined,
    @Body() event: GameFinish,
  ) {
    const source = gameSource(id);
    const hash = (value: string) => createHash('sha256').update(value).digest();
    if (!source || !key || !timingSafeEqual(hash(source.secret), hash(key))) {
      throw new UnauthorizedException('Invalid game credential');
    }
    return this.results.gameFinish(id, event, source.publisherId);
  }
}
