import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'crypto';

/**
 * Cifrado en reposo AES-256-GCM para datos sensibles del onboarding
 * (SSN/ITIN/EIN, cuentas bancarias, número de ID, fecha de nacimiento, archivos
 * y PDFs). Clave: `ONBOARDING_ENC_KEY` = 32 bytes en base64.
 *
 * Sin clave válida `isOnboardingCryptoReady()` es false y las funciones lanzan:
 * los endpoints de onboarding deben responder 503 antes de llegar aquí.
 *
 * Formatos:
 *  - encryptField: "v1:" + base64(iv[12] | tag[16] | ciphertext)
 *  - encryptBuffer: "QPE1" (4 bytes) | iv[12] | tag[16] | ciphertext
 *
 * GCM autentica: cualquier byte alterado (o clave distinta) hace fallar el descifrado.
 */

const IV_LEN = 12;
const TAG_LEN = 16;
const FIELD_PREFIX = 'v1:';
const BUFFER_MAGIC = Buffer.from('QPE1', 'ascii');

let cachedRaw: string | undefined;
let cachedKey: Buffer | null = null;

const loadKey = (): Buffer | null => {
  const raw = (process.env.ONBOARDING_ENC_KEY ?? '').trim();
  if (raw === cachedRaw) return cachedKey;
  cachedRaw = raw;
  cachedKey = null;
  if (!raw) return null;
  try {
    const key = Buffer.from(raw, 'base64');
    cachedKey = key.length === 32 ? key : null;
  } catch {
    cachedKey = null;
  }
  return cachedKey;
};

const requireKey = (): Buffer => {
  const key = loadKey();
  if (!key) throw new Error('ONBOARDING_ENC_KEY no configurada o inválida (se esperan 32 bytes en base64)');
  return key;
};

export const isOnboardingCryptoReady = (): boolean => loadKey() !== null;

const seal = (key: Buffer, plain: Buffer): Buffer => {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]);
};

const open = (key: Buffer, sealed: Buffer): Buffer => {
  if (sealed.length < IV_LEN + TAG_LEN) throw new Error('Dato cifrado inválido');
  const iv = sealed.subarray(0, IV_LEN);
  const tag = sealed.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const ct = sealed.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
};

export const encryptField = (plain: string): string => {
  const key = requireKey();
  return FIELD_PREFIX + seal(key, Buffer.from(String(plain ?? ''), 'utf8')).toString('base64');
};

export const decryptField = (enc: string): string => {
  const key = requireKey();
  if (typeof enc !== 'string' || !enc.startsWith(FIELD_PREFIX)) throw new Error('Formato de campo cifrado desconocido');
  return open(key, Buffer.from(enc.slice(FIELD_PREFIX.length), 'base64')).toString('utf8');
};

export const encryptBuffer = (buf: Buffer): Buffer => {
  const key = requireKey();
  return Buffer.concat([BUFFER_MAGIC, seal(key, buf)]);
};

export const decryptBuffer = (buf: Buffer): Buffer => {
  const key = requireKey();
  if (!Buffer.isBuffer(buf) || buf.length < BUFFER_MAGIC.length || !buf.subarray(0, 4).equals(BUFFER_MAGIC)) {
    throw new Error('Formato de archivo cifrado desconocido');
  }
  return open(key, buf.subarray(BUFFER_MAGIC.length));
};

/**
 * Sub-clave derivada (HMAC-SHA256 de la clave maestra con una etiqueta), para
 * firmar URLs o hashear OTPs sin reutilizar la clave de cifrado directamente.
 */
export const deriveOnboardingSubkey = (label: string): Buffer =>
  createHmac('sha256', requireKey()).update(`qps-onboarding:${label}`).digest();
