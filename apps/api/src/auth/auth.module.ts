import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Module,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from '../../lib/db/database.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TurnkeyGateway } from './turnkey.gateway';
import { VERIFIED_PRINCIPAL, type PrincipalRequest } from '../common/principal';
import { AccessModule, AccessService } from '../access/access.service';

@Injectable()
class ResolveSession implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly access: AccessService,
  ) {}
  async canActivate(context: ExecutionContext) {
    if (Reflect.getMetadata('livekitWebhook', context.getHandler()) === true)
      return true;
    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    const authorization = request.header('authorization');
    if (!authorization) return true;
    if (!authorization.startsWith('Bearer '))
      throw new UnauthorizedException('Sign in to continue');
    const { user, session } = await this.auth.authenticate(
      authorization.slice(7),
    );
    request[VERIFIED_PRINCIPAL] = {
      userId: user.id,
      sessionId: session.id,
      capabilities: new Set(
        session.staffVerifiedUntil && session.staffVerifiedUntil > new Date()
          ? await this.access.capabilities(user.id, { type: 'platform' })
          : [],
      ),
    };
    return true;
  }
}

@Module({
  imports: [DatabaseModule, AccessModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    TurnkeyGateway,
    { provide: APP_GUARD, useClass: ResolveSession },
  ],
  exports: [AuthService, TurnkeyGateway],
})
export class AuthModule {}
