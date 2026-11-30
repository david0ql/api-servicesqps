import { randomBytes } from 'crypto';

import { createUrlSignature, verifyUrlSignature } from '../storage/signed-url';
import { isAllowedWhilePasswordChangePending } from '../../auth/password-change.util';

describe('URLs firmadas de vista previa', () => {
  beforeAll(() => {
    process.env.ONBOARDING_ENC_KEY = randomBytes(32).toString('base64');
  });

  it('válida dentro de la vigencia, inválida al vencer o con otro recurso', () => {
    const now = Date.now();
    const { exp, sig } = createUrlSignature('file-1', 300, 'file', now);
    expect(verifyUrlSignature('file-1', exp, sig, 'file', now)).toBe(true);
    expect(verifyUrlSignature('file-1', String(exp), sig, 'file', now + 299_000)).toBe(true);
    expect(verifyUrlSignature('file-1', exp, sig, 'file', now + 301_000)).toBe(false);
    expect(verifyUrlSignature('file-2', exp, sig, 'file', now)).toBe(false);
    expect(verifyUrlSignature('file-1', exp + 1000, sig, 'file', now)).toBe(false);
    expect(verifyUrlSignature('file-1', exp, sig, 'other-scope', now)).toBe(false);
    expect(verifyUrlSignature('file-1', exp, undefined, 'file', now)).toBe(false);
  });
});

describe('allowlist del cambio de clave (onboarding en la app)', () => {
  it.each([
    ['GET', '/me/onboarding'],
    ['GET', '/me/onboarding?lang=es'],
    ['POST', '/me/training/app_usage/progress'],
    ['POST', '/me/training/app_usage/complete'],
    ['GET', '/me/legal/signatures'],
    ['POST', '/me/legal/12/sign'],
  ])('%s %s permitido', (method, url) => expect(isAllowedWhilePasswordChangePending(method, url, '3')).toBe(true));

  it.each([
    ['POST', '/me/onboarding'],
    ['GET', '/me/other'],
    ['GET', '/services/me/legal'],
  ])('%s %s sigue bloqueado', (method, url) => expect(isAllowedWhilePasswordChangePending(method, url, '3')).toBe(false));
});
