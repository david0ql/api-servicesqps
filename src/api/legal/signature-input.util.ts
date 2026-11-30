import { BadRequestException } from '@nestjs/common';
import { PNG } from 'pngjs';

/**
 * Validación de la firma y los consentimientos (puro, sin BD) para poder testearlo.
 */

export const MAX_SIGNATURE_BYTES = 500 * 1024;
export const MAX_SIGNATURE_DIMENSION = 3000;
/** Mínimo de píxeles "con tinta" para considerar que la firma no está en blanco. */
export const MIN_INK_PIXELS = 60;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type SignatureMethod = 'drawn' | 'typed';

export interface SignatureInput {
  method: SignatureMethod;
  imageDataUrl?: string | null;
  typedName?: string | null;
}

export interface ValidatedSignature {
  method: SignatureMethod;
  /** PNG re-codificado (sin metadatos ni payloads extra). Solo 'drawn'. */
  png?: Buffer;
  typedName?: string;
}

export const REQUIRED_CONSENTS = ['read', 'authorize', 'esign'] as const;

/** Quita etiquetas, caracteres de control y espacios repetidos. */
export const sanitizePlainText = (value: unknown, maxLen = 150): string =>
  String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);

export const validateFullName = (value: unknown): string => {
  const name = sanitizePlainText(value, 150);
  if (name.length < 3 || !/\p{L}/u.test(name)) {
    throw new BadRequestException({
      code: 'INVALID_FULL_NAME',
      message: 'Full name is required.',
    });
  }
  return name;
};

export const validateConsents = (
  consents: unknown,
): Record<(typeof REQUIRED_CONSENTS)[number], true> => {
  const c = (consents ?? {}) as Record<string, unknown>;
  const missing = REQUIRED_CONSENTS.filter((k) => c[k] !== true);
  if (missing.length) {
    throw new BadRequestException({
      code: 'CONSENTS_REQUIRED',
      message: 'All three declarations must be accepted.',
      missing,
    });
  }
  return { read: true, authorize: true, esign: true };
};

export const decodePngDataUrl = (dataUrl: unknown): Buffer => {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/.exec(
    String(dataUrl ?? ''),
  );
  if (!m)
    throw new BadRequestException({
      code: 'INVALID_SIGNATURE',
      message: 'Signature must be a PNG data URL.',
    });
  // base64 de 500KB ~ 683KB de texto: corta antes de decodificar.
  if (m[1].length > Math.ceil((MAX_SIGNATURE_BYTES * 4) / 3) + 16) {
    throw new BadRequestException({
      code: 'SIGNATURE_TOO_LARGE',
      message: 'Signature image is too large.',
    });
  }
  const buf = Buffer.from(m[1].replace(/\s/g, ''), 'base64');
  if (buf.length > MAX_SIGNATURE_BYTES) {
    throw new BadRequestException({
      code: 'SIGNATURE_TOO_LARGE',
      message: 'Signature image is too large.',
    });
  }
  if (
    buf.length < PNG_MAGIC.length ||
    !buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)
  ) {
    throw new BadRequestException({
      code: 'INVALID_SIGNATURE',
      message: 'Signature must be a PNG image.',
    });
  }
  return buf;
};

/**
 * Cuenta píxeles con "tinta": opacos (alpha > 32) y no casi blancos. Así una
 * imagen transparente o un lienzo blanco sin trazos cuentan 0.
 */
export const countInkPixels = (bitmap: {
  data: Buffer | Uint8Array;
  width: number;
  height: number;
}): number => {
  const { data, width, height } = bitmap;
  let ink = 0;
  for (let i = 0; i < width * height * 4; i += 4) {
    const a = data[i + 3];
    if (a <= 32) continue;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < 200) ink++;
  }
  return ink;
};

/**
 * Decodifica con pngjs (síncrono: un PNG corrupto lanza en vez de colgar la
 * petición, cosa que sí pasa con Jimp.read), valida dimensiones ANTES de
 * descomprimir (evita bombas de descompresión) y re-codifica (elimina chunks
 * de texto, datos tras IEND, etc.).
 */
export const validateDrawnSignature = async (
  dataUrl: unknown,
): Promise<Buffer> => {
  const buf = decodePngDataUrl(dataUrl);
  const invalid = (message: string) =>
    new BadRequestException({ code: 'INVALID_SIGNATURE', message });
  if (buf.length < 24 || buf.toString('ascii', 12, 16) !== 'IHDR')
    throw invalid('Signature image could not be read.');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (
    width < 20 ||
    height < 10 ||
    width > MAX_SIGNATURE_DIMENSION ||
    height > MAX_SIGNATURE_DIMENSION
  ) {
    throw invalid('Signature image has invalid dimensions.');
  }
  let png: PNG;
  try {
    png = PNG.sync.read(buf);
  } catch {
    throw invalid('Signature image could not be read.');
  }
  if (countInkPixels(png) < MIN_INK_PIXELS) {
    throw new BadRequestException({
      code: 'BLANK_SIGNATURE',
      message: 'Signature is blank.',
    });
  }
  return PNG.sync.write(png, { colorType: 6 });
};

export const validateSignatureInput = async (
  input: SignatureInput | null | undefined,
): Promise<ValidatedSignature> => {
  if (!input || (input.method !== 'drawn' && input.method !== 'typed')) {
    throw new BadRequestException({
      code: 'INVALID_SIGNATURE',
      message: 'Signature method must be drawn or typed.',
    });
  }
  if (input.method === 'drawn') {
    return {
      method: 'drawn',
      png: await validateDrawnSignature(input.imageDataUrl),
    };
  }
  const typedName = sanitizePlainText(input.typedName, 150);
  if (typedName.length < 3 || !/\p{L}/u.test(typedName)) {
    throw new BadRequestException({
      code: 'INVALID_SIGNATURE',
      message: 'Typed signature (full name) is required.',
    });
  }
  return { method: 'typed', typedName };
};
