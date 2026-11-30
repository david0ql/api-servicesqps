import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CleanerApplicationsEntity } from '../../../entities/cleaner_applications.entity';
import { ApplicantTokenService } from './applicant-token.service';

/**
 * Guard de las rutas /onboarding/me/*: exige el JWT de aspirante
 * (aud=applicant). Rechaza JWT de usuarios. Deja la solicitud en
 * `req.applicant` (sin `sensitiveEnc`). No usa `req.user`, así que el
 * interceptor de aprobaciones deja pasar estas rutas.
 */
@Injectable()
export class ApplicantAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: ApplicantTokenService,
    @InjectRepository(CleanerApplicationsEntity)
    private readonly applications: Repository<CleanerApplicationsEntity>,
  ) { }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = String(req.headers?.authorization ?? '');
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) throw new UnauthorizedException('Applicant token required');
    const applicationId = this.tokens.verify(match[1].trim());
    if (!applicationId) throw new UnauthorizedException('Invalid applicant token');
    const application = await this.applications.findOne({ where: { id: applicationId } });
    if (!application || application.status === 'purged') throw new UnauthorizedException('Application not found');
    req.applicant = application;
    return true;
  }
}

/** Solicitud del aspirante autenticado (puesta por ApplicantAuthGuard). */
export const CurrentApplicant = createParamDecorator((_: unknown, ctx: ExecutionContext): CleanerApplicationsEntity => {
  const req = ctx.switchToHttp().getRequest();
  if (!req.applicant) throw new UnauthorizedException('Applicant token required');
  return req.applicant;
});
