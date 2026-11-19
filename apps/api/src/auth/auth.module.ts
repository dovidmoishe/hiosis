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

@Injectable()
class ResolveSession implements CanActivate {
  constructor(private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    const authorization = request.header('authorization');
    if (!authorization) return true;
    if (!authorization.startsWith('Bearer '))
      throw new UnauthorizedException('Sign in to continue');
    const { user } = await this.auth.authenticate(authorization.slice(7));
    // Phase 5 supplies resource-scoped grants; authenticating never grants staff capabilities.
    request[VERIFIED_PRINCIPAL] = { userId: user.id, capabilities: new Set() };
    return true;
  }
}

@Module({
  imports: [DatabaseModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    TurnkeyGateway,
    { provide: APP_GUARD, useClass: ResolveSession },
  ],
  exports: [AuthService],
})
export class AuthModule {}
