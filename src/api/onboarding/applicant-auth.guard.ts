import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import envVars from '../../config/env';

/**
 * Guard del aspirante (auto-registro de cleaners): JWT con `aud: 'applicant'` y
 * `sub: applicationId`, firmado con JWT_SECRET. Un JWT de usuario (sin aud) no pasa.
 * Deja `req.applicant = { applicationId }`.
 */
@Injectable()
export class ApplicantAuthGuard implements CanActivate {
  private readonly jwt = new JwtService({ secret: envVars.JWT_SECRET });

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const header = String(req.headers?.authorization ?? '');
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) throw new UnauthorizedException();

    let payload: any;
    try {
      payload = this.jwt.verify(match[1].trim(), { audience: 'applicant' });
    } catch {
      throw new UnauthorizedException();
    }
    if (!payload?.sub) throw new UnauthorizedException();

    req.applicant = { applicationId: String(payload.sub) };
    return true;
  }
}
