import {
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DatabaseModule } from '../../lib/db/database.module';
import { BroadcastModule } from '../broadcast/broadcast.module';
import { PublicService } from './public.service';
class DiscoveryDto {
  @IsOptional() @IsString() @MaxLength(80) query?: string;
  @IsOptional() @IsUUID() gameId?: string;
  @IsOptional() @IsIn(['official', 'community', 'publisher']) category?: string;
  @IsOptional()
  @IsIn(['all', 'live', 'upcoming', 'completed', 'cancelled'])
  status?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000)
  offset?: number;
}
@Controller('public')
class PublicController {
  constructor(private readonly service: PublicService) {}
  @Get('seasons/:id') season(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.season(id);
  }
  @Get('tournaments') discover(@Query() q: DiscoveryDto) {
    return this.service.discover(q);
  }
  @Get('tournaments/:id') event(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.event(id);
  }
  @Get('matches/:id') match(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.match(id);
  }
}
@Module({
  imports: [DatabaseModule, BroadcastModule],
  providers: [PublicService],
  controllers: [PublicController],
  exports: [PublicService],
})
export class PublicModule {}
