import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CleanerApplicationsEntity } from '../../../entities/cleaner_applications.entity';
import { ApplicantTokenService } from './applicant-token.service';
import { ApplicationStatus, OPEN_STATUSES } from '../onboarding.constants';

/**
 * La solicitud de este navegador ya no existe (la eliminaron) o ya no se puede
 * retomar. La web cierra esa sesión vieja y deja empezar de cero; antes pedía un
 * código por SMS que nunca iba a llegar.
 */
const gone = () => new UnauthorizedException({ statusCode: 401, code: 'APPLICATION_GONE', message: 'Application not found' });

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
    const token = match[1].trim();
    const applicationId = this.tokens.verify(token);
    if (!applicationId) {
      const expiredId = this.tokens.verify(token, { allowExpired: true });
      if (expiredId) {
        const old = await this.applications.findOne({ where: { id: expiredId } });
        if (!old || !OPEN_STATUSES.includes(old.status as ApplicationStatus)) throw gone();
      }
      throw new UnauthorizedException('Invalid applicant token');
    }
    const application = await this.applications.findOne({ where: { id: applicationId } });
    if (!application || application.status === 'purged') throw gone();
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
