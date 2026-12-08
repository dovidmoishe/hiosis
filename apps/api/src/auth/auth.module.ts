import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Module,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { PATH_METADATA } from '@nestjs/common/constants';
import { DatabaseModule } from '../../lib/db/database.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TurnkeyGateway } from './turnkey.gateway';
import { VERIFIED_PRINCIPAL, type PrincipalRequest } from '../common/principal';
import { AccessModule, AccessService } from '../access/access.service';
import { PUBLIC_ROUTE } from './public';

const PUBLIC_CONTROLLERS = new Set(['public', 'health']);

@Injectable()
class ResolveSession implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly access: AccessService,
    private readonly reflector: Reflector,
  ) {}
  private isPublic(context: ExecutionContext) {
    return (
      this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [
        context.getHandler(),
        context.getClass(),
      ]) === true ||
      PUBLIC_CONTROLLERS.has(
        String(Reflect.getMetadata(PATH_METADATA, context.getClass())),
      )
    );
  }
  async canActivate(context: ExecutionContext) {
    if (Reflect.getMetadata('livekitWebhook', context.getHandler()) === true)
      return true;
    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    const authorization = request.header('authorization');
    if (!authorization) return true;
    let identity: Awaited<ReturnType<AuthService['authenticate']>>;
    try {
      if (!authorization.startsWith('Bearer '))
        throw new UnauthorizedException('Sign in to continue');
      identity = await this.auth.authenticate(authorization.slice(7));
    } catch (e) {
      if (e instanceof UnauthorizedException && this.isPublic(context))
        return true;
      throw e;
    }
    const { user, session } = identity;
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
