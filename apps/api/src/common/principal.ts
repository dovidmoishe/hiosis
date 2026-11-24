import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import type { Request } from 'express';

// Only a server identity adapter may attach this symbol.
// No header, environment switch, or role selector creates an authenticated principal.
export const VERIFIED_PRINCIPAL = Symbol('verified-principal');
export interface Principal {
  userId: string;
  sessionId?: string;
  capabilities: ReadonlySet<string>;
}
export type PrincipalRequest = Request & { [VERIFIED_PRINCIPAL]?: Principal };
export function principal(request: PrincipalRequest): Principal {
  const actor = request[VERIFIED_PRINCIPAL];
  if (!actor) throw new UnauthorizedException('Sign in to continue');
  return actor;
}
export function requireCapability(actor: Principal, capability: string): void {
  if (!actor.capabilities.has(capability))
    throw new ForbiddenException('Access denied');
}
@Injectable()
export class PrincipalGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    principal(context.switchToHttp().getRequest<PrincipalRequest>());
    return true;
  }
}
