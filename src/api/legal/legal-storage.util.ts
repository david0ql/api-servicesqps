import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { isAbsolute, join, resolve, sep } from 'path';

import { decryptBuffer, encryptBuffer } from '../../common/crypto/field-crypto';

/**
 * Almacenamiento cifrado de PDFs y firmas en secure-storage/legal/ (NO servido
 * estáticamente). En BD se guarda la ruta relativa "legal/<uuid>.bin".
 */

/**
 * Raíz del almacenamiento seguro. Es la MISMA que usa el core de onboarding
 * (ONBOARDING_STORAGE_DIR) para que archivos y PDFs firmados vivan juntos y no
 * dependan del directorio desde el que arranca el proceso. SECURE_STORAGE_DIR
 * sigue disponible como override explícito.
 */
export const secureStorageRoot = (): string => {
  const configured = (
    process.env.SECURE_STORAGE_DIR ||
    process.env.ONBOARDING_STORAGE_DIR ||
    ''
  ).trim();
  if (!configured) return resolve(join(process.cwd(), 'secure-storage'));
  return isAbsolute(configured)
    ? resolve(configured)
    : resolve(join(process.cwd(), configured));
};

const LEGAL_SUBDIR = 'legal';

const resolveSafe = (relPath: string): string => {
  const root = secureStorageRoot();
  const full = resolve(root, relPath);
  if (!full.startsWith(root + sep))
    throw new Error('Ruta de almacenamiento inválida');
  return full;
};

export const writeEncryptedLegalBlob = async (
  plain: Buffer,
): Promise<string> => {
  const dir = join(secureStorageRoot(), LEGAL_SUBDIR);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const rel = `${LEGAL_SUBDIR}/${randomUUID()}.bin`;
  await writeFile(resolveSafe(rel), encryptBuffer(plain), { mode: 0o600 });
  return rel;
};

export const readEncryptedLegalBlob = async (
  relPath: string,
): Promise<Buffer> => decryptBuffer(await readFile(resolveSafe(relPath)));

// ---------------------------------------------------------------- URLs firmadas

export const SIGNED_URL_TTL_SECONDS = 5 * 60;

// process.env directo (ya validado por config/env al arrancar) para no acoplar los tests a la config completa.
const urlSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET no configurado');
  return `${secret}::qps-legal-files`;
};

export const signLegalFile = (signatureId: string, exp: number): string =>
  createHmac('sha256', urlSecret())
    .update(`legal-file:${signatureId}:${exp}`)
    .digest('base64url');

export const verifyLegalFileSignature = (
  signatureId: string,
  exp: unknown,
  sig: unknown,
  nowMs = Date.now(),
): boolean => {
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || expNum * 1000 < nowMs) return false;
  if (typeof sig !== 'string' || !sig) return false;
  const expected = Buffer.from(signLegalFile(signatureId, expNum));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
};

export const publicApiBaseUrl = (): string =>
  String(
    process.env.LEGAL_PUBLIC_BASE_URL ||
      process.env.REPORTS_PUBLIC_BASE_URL ||
      'http://localhost:3000',
  ).replace(/\/+$/, '');

/** URL absoluta y de corta duración para descargar el PDF de una firma. */
export const buildLegalFileUrl = (
  signatureId: string,
  nowMs = Date.now(),
): string => {
  const exp = Math.floor(nowMs / 1000) + SIGNED_URL_TTL_SECONDS;
  return `${publicApiBaseUrl()}/legal/files/${encodeURIComponent(signatureId)}?exp=${exp}&sig=${signLegalFile(signatureId, exp)}`;
};
