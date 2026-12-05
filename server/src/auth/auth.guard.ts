import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { AUTH, type Auth, type AuthSession } from './auth.js';
import type { Role } from './roles.js';

declare module 'express' {
  interface Request {
    session?: AuthSession;
  }
}

const IS_PUBLIC = 'isPublic';
const ROLES = 'roles';
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Restricts a route to these console roles; without it every signed-in role may call it. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Global guard for ThinMe routes; Better Auth's own routes under /api/auth never reach Nest. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    // SameSite cookies do not stop another site on the same host (a different port): check the origin.
    const origin = request.headers.origin;
    if (
      !SAFE_METHODS.has(request.method) &&
      origin &&
      URL.parse(origin)?.host !== request.headers.host
    ) {
      throw new ForbiddenException("Richiesta da un'origine non consentita.");
    }
    const target = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, target)) {
      return true;
    }
    const session = await this.auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
    });
    if (!session) throw new UnauthorizedException();
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, target);
    if (roles && !roles.includes(session.user.role as Role)) {
      throw new ForbiddenException('Operazione non consentita al tuo ruolo.');
    }
    request.session = session;
    return true;
  }
}
