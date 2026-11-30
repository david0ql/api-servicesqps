jest.mock('src/config/env', () => ({
  __esModule: true,
  default: { JWT_SECRET: 'test' },
}));

import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { ApplicantAuthGuard } from '../onboarding/applicant-auth.guard';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { isAllowedWhilePasswordChangePending } from '../auth/password-change.util';

const ctx = (authorization?: string) => {
  const req: any = { headers: authorization ? { authorization } : {} };
  return {
    req,
    context: { switchToHttp: () => ({ getRequest: () => req }) } as any,
  };
};

describe('ApplicantAuthGuard', () => {
  const jwt = new JwtService({ secret: 'test' });
  const guard = new ApplicantAuthGuard();

  it('acepta JWT de aspirante y deja req.applicant', () => {
    const token = jwt.sign(
      { sub: 42 },
      { audience: 'applicant', expiresIn: '7d' },
    );
    const { req, context } = ctx(`Bearer ${token}`);
    expect(guard.canActivate(context)).toBe(true);
    expect(req.applicant).toEqual({ applicationId: '42' });
  });

  it('rechaza JWT de usuario, otra audiencia, otro secreto o sin token', () => {
    const userToken = jwt.sign({ id: '3', email: 'a@b.c' });
    const otherAud = jwt.sign({ sub: 1 }, { audience: 'user' });
    const otherSecret = new JwtService({ secret: 'x' }).sign(
      { sub: 1 },
      { audience: 'applicant' },
    );
    for (const t of [userToken, otherAud, otherSecret]) {
      expect(() => guard.canActivate(ctx(`Bearer ${t}`).context)).toThrow(
        UnauthorizedException,
      );
    }
    expect(() => guard.canActivate(ctx().context)).toThrow(
      UnauthorizedException,
    );
  });
});

describe('JwtStrategy con token de aspirante', () => {
  it('401 y no consulta usuarios (evita findOne con id undefined)', async () => {
    const repo = { findOne: jest.fn() };
    const strategy = new JwtStrategy(repo as any);
    await expect(
      strategy.validate(
        { method: 'GET', originalUrl: '/me/legal/signatures' },
        { sub: '42', aud: 'applicant' } as any,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repo.findOne).not.toHaveBeenCalled();
  });
});

describe('allowlist del cambio de clave: /me/legal', () => {
  it.each([
    ['GET', '/me/legal/signatures'],
    ['GET', '/me/legal/pending?lang=es'],
    ['POST', '/me/legal/12/sign'],
  ])('%s %s permitido', (method, url) => {
    expect(isAllowedWhilePasswordChangePending(method, url, '3')).toBe(true);
  });

  it('no abre otras rutas', () => {
    expect(
      isAllowedWhilePasswordChangePending(
        'POST',
        '/admin/legal/documents',
        '3',
      ),
    ).toBe(false);
    expect(
      isAllowedWhilePasswordChangePending('DELETE', '/me/legal/12/sign', '3'),
    ).toBe(false);
  });
});
