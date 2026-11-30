import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { ROLE_ADMIN_PAPEL, ROLE_SUPER_ADMIN } from '../../../constants/roles';

export const SUPER_ADMIN_ONLY_KEY = 'onboardingSuperAdminOnly';
/** Solo rol 1 (ni siquiera el Admin Papel vía aprobación). Ej.: revelar datos sensibles. */
export const SuperAdminOnly = () => SetMetadata(SUPER_ADMIN_ONLY_KEY, true);

/**
 * Va DESPUÉS de AuthGuard('jwt'). Rol 1: todo. Rol 9 (Admin Papel): lecturas;
 * sus POST/PUT pasan por el ApprovalInterceptor global (quedan en aprobación).
 */
@Injectable()
export class OnboardingAdminGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) { }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const roleId = String(req.user?.user?.roleId ?? '');
    const superOnly = this.reflector.getAllAndOverride<boolean>(SUPER_ADMIN_ONLY_KEY, [context.getHandler(), context.getClass()]);
    if (roleId === ROLE_SUPER_ADMIN) return true;
    if (roleId === ROLE_ADMIN_PAPEL && !superOnly) return true;
    throw new ForbiddenException('Not allowed');
  }
}
