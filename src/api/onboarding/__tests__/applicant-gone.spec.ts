jest.mock('src/config/env', () => ({ __esModule: true, default: { JWT_SECRET: 'test', ONBOARDING_JWT_SECRET: '' } }));

import { JwtService } from '@nestjs/jwt';
import { ApplicantAuthGuard } from '../auth/applicant-auth.guard';
import { APPLICANT_ISSUER, ApplicantTokenService, applicantJwtSecret } from '../auth/applicant-token.service';
import { APPLICANT_AUDIENCE } from '../onboarding.constants';

const expired = (id: string, secret = applicantJwtSecret()) =>
  new JwtService({ secret }).sign({ typ: 'applicant' }, { subject: id, audience: APPLICANT_AUDIENCE, issuer: APPLICANT_ISSUER, expiresIn: -10 });

const run = async (token: string, app: any) => {
  const guard = new ApplicantAuthGuard(new ApplicantTokenService(), { findOne: async () => app } as any);
  const req: any = { headers: { authorization: `Bearer ${token}` } };
  try {
    await guard.canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as any);
    return 'ok';
  } catch (e: any) {
    return e.getResponse().code ?? 'unauthorized';
  }
};

describe('sesión de una solicitud que ya no existe', () => {
  it('avisa APPLICATION_GONE si la eliminaron, con la sesión vigente o vencida', async () => {
    const live = new ApplicantTokenService().sign('2');
    expect(await run(live, { id: '2', status: 'purged' })).toBe('APPLICATION_GONE');
    expect(await run(live, null)).toBe('APPLICATION_GONE');
    expect(await run(expired('2'), { id: '2', status: 'purged' })).toBe('APPLICATION_GONE');
    expect(await run(expired('2'), { id: '2', status: 'rejected' })).toBe('APPLICATION_GONE');
  });
  it('vencida pero abierta sigue pidiendo el código; firma falsa no revela nada', async () => {
    expect(await run(expired('2'), { id: '2', status: 'draft' })).toBe('unauthorized');
    expect(await run(expired('2', 'otra-clave'), null)).toBe('unauthorized');
    expect(await run(new ApplicantTokenService().sign('2'), { id: '2', status: 'draft' })).toBe('ok');
  });
});
