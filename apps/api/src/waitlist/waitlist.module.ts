import { Body, Controller, HttpCode, Module, Post, Req } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { DatabaseModule } from '../../lib/db/database.module';
import { DatabaseService } from '../../lib/db/database.service';
import { waitlistSignups } from '../../lib/db/schema';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';

export const waitlistRoles = ['player', 'organiser', 'fan', 'studio'] as const;

export class JoinDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
  @IsIn(waitlistRoles) role!: (typeof waitlistRoles)[number];
}

@Controller('public/waitlist')
export class WaitlistController {
  constructor(
    private readonly database: DatabaseService,
    private readonly auth: AuthService,
  ) {}
  // Same response for new and existing emails, so the endpoint never reveals who signed up.
  @Post()
  @HttpCode(202)
  async join(@Body() body: JoinDto, @Req() request: Request) {
    await this.auth.limit(`waitlist-ip:${request.ip ?? 'unknown'}`, 10, 600);
    await this.database.db
      .insert(waitlistSignups)
      .values({ email: body.email, role: body.role })
      .onConflictDoNothing();
    return { status: 'joined' };
  }
}

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [WaitlistController],
})
export class WaitlistModule {}
