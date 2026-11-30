import { createHmac, timingSafeEqual } from 'crypto';
import { deriveOnboardingSubkey } from '../../../common/crypto/field-crypto';

/** Vigencia por defecto de las URLs firmadas de vista previa. */
export const PREVIEW_URL_TTL_SEC = 5 * 60;

const sign = (resourceId: string, exp: number, scope: string): string =>
  createHmac('sha256', deriveOnboardingSubkey('signed-url'))
    .update(`${scope}|${resourceId}|${exp}`)
    .digest('base64url');

/** Firma HMAC para `resourceId` que vence en `exp` (epoch en segundos). */
export const createUrlSignature = (resourceId: string, ttlSec = PREVIEW_URL_TTL_SEC, scope = 'file', now = Date.now()) => {
  const exp = Math.floor(now / 1000) + ttlSec;
  return { exp, sig: sign(resourceId, exp, scope) };
};

export const verifyUrlSignature = (
  resourceId: string,
  exp: unknown,
  sig: unknown,
  scope = 'file',
  now = Date.now(),
): boolean => {
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || typeof sig !== 'string' || !sig) return false;
  if (expNum < Math.floor(now / 1000)) return false;
  const expected = Buffer.from(sign(resourceId, expNum, scope));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
};
