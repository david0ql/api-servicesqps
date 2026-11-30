jest.mock('src/config/env', () => ({
  __esModule: true,
  default: { JWT_SECRET: 'test' },
}));

import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { isAllowedWhilePasswordChangePending } from '../auth/password-change.util';

const ctx = (authorization?: string) => {
  const req: any = { headers: authorization ? { authorization } : {} };
  return {
    req,
    context: { switchToHttp: () => ({ getRequest: () => req }) } as any,
  };
};

// El guard de aspirante es el del core (tests en onboarding/__tests__).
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
