import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';

import envVars from '../../../config/env';
import { APPLICANT_AUDIENCE } from '../onboarding.constants';

export const APPLICANT_TOKEN_TTL = '7d';
export const APPLICANT_ISSUER = 'qps-onboarding';

export interface ApplicantTokenPayload {
  sub: string;
  aud: typeof APPLICANT_AUDIENCE;
  typ: 'applicant';
}

/**
 * Secreto del JWT de aspirantes: ONBOARDING_JWT_SECRET o, si no hay, uno
 * derivado de JWT_SECRET. Nunca es igual al de usuarios, así que un token de
 * aspirante no valida en JwtStrategy (y JwtStrategy además rechaza aud=applicant).
 */
export const applicantJwtSecret = (): string => {
  const configured = (envVars.ONBOARDING_JWT_SECRET ?? '').trim();
  if (configured) return configured;
  return createHash('sha256').update(`${envVars.JWT_SECRET}:qps-applicant-v1`).digest('hex');
};

@Injectable()
export class ApplicantTokenService {
  private jwt(): JwtService {
    return new JwtService({ secret: applicantJwtSecret() });
  }

  sign(applicationId: string): string {
    return this.jwt().sign(
      { typ: 'applicant' },
      { subject: String(applicationId), audience: APPLICANT_AUDIENCE, issuer: APPLICANT_ISSUER, expiresIn: APPLICANT_TOKEN_TTL },
    );
  }

  /** `allowExpired`: la firma sigue siendo obligatoria; solo sirve para saber si la solicitud aún existe. */
  /** Devuelve el applicationId o null si el token no es un token de aspirante válido. */
  verify(token: string, opts: { allowExpired?: boolean } = {}): string | null {
    try {
      const payload = this.jwt().verify<ApplicantTokenPayload>(token, {
        audience: APPLICANT_AUDIENCE,
        issuer: APPLICANT_ISSUER,
        algorithms: ['HS256'],
        ignoreExpiration: !!opts.allowExpired,
      });
      if (payload?.typ !== 'applicant' || !payload.sub || !/^\d+$/.test(String(payload.sub))) return null;
      return String(payload.sub);
    } catch {
      return null;
    }
  }
}
