/**
 * Inspección y saneamiento de archivos subidos (sin disco ni BD).
 *
 *  - Lista blanca por magic bytes (no por extensión ni Content-Type):
 *    JPEG, PNG, HEIC/HEIF y PDF. (WebP: ver nota en processUpload.)
 *  - Imágenes: se decodifican y re-codifican a JPEG con jimp (JS puro), lo que
 *    elimina EXIF/GPS y cualquier payload añadido; lado mayor <= 2000 px.
 *  - PDFs: se rechazan si contienen acciones/JS/adjuntos (también dentro de
 *    streams comprimidos) o si están cifrados.
 */
import { inflateSync } from 'zlib';
import { fromBuffer } from 'file-type';
import Jimp from 'jimp';
import convertHeic from 'heic-convert';
import { PDFDocument } from 'pdf-lib';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 2000;
/** Tope de píxeles de la imagen de entrada (anti "decompression bomb"). */
export const MAX_INPUT_PIXELS = 60_000_000;
export const JPEG_QUALITY = 85;

export class UploadRejectedError extends Error {
  constructor(public readonly reason: string, message: string) {
    super(message);
  }
}

export type SniffedType = 'image/jpeg' | 'image/png' | 'image/heic' | 'image/webp' | 'application/pdf';

const HEIF_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'];

/** Tipo real por magic bytes, o null si no está en la lista blanca. */
export const sniffFileType = async (buf: Buffer): Promise<SniffedType | null> => {
  if (!buf || buf.length < 12) return null;
  const detected = await fromBuffer(buf).catch(() => undefined);
  const mime = detected?.mime as string | undefined;
  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp' || mime === 'application/pdf') return mime;
  if (mime === 'image/heic' || mime === 'image/heif') return 'image/heic';
  // Respaldo HEIF por la caja ftyp (file-type no reconoce todas las marcas).
  if (buf.toString('ascii', 4, 8) === 'ftyp' && HEIF_BRANDS.includes(buf.toString('ascii', 8, 12))) return 'image/heic';
  return null;
};

/** Ancho/alto leyendo solo la cabecera (PNG IHDR / JPEG SOFn). null si no se pudo leer. */
export const readImageDimensions = (buf: Buffer, type: SniffedType): { width: number; height: number } | null => {
  try {
    if (type === 'image/png') {
      if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (type === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < buf.length) {
        if (buf[offset] !== 0xff) {
          offset++;
          continue;
        }
        const marker = buf[offset + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        const length = buf.readUInt16BE(offset + 2);
        const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof) return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
        offset += 2 + length;
      }
    }
  } catch {
    return null;
  }
  return null;
};

/** Re-codifica a JPEG (sin metadatos), con el lado mayor <= MAX_IMAGE_DIMENSION. */
export const reencodeImage = async (buf: Buffer, type: SniffedType): Promise<Buffer> => {
  let input = buf;
  let inputType = type;
  if (type === 'image/heic') {
    try {
      input = Buffer.from(await convertHeic({ buffer: buf, format: 'JPEG', quality: 0.92 }));
      inputType = 'image/jpeg';
    } catch {
      throw new UploadRejectedError('invalid_image', 'No se pudo leer la imagen HEIC');
    }
  }
  const dims = readImageDimensions(input, inputType);
  if (dims && dims.width * dims.height > MAX_INPUT_PIXELS) {
    throw new UploadRejectedError('image_too_large', 'La imagen tiene demasiados píxeles');
  }

  let image: Jimp;
  try {
    image = await Jimp.read(input);
  } catch {
    throw new UploadRejectedError('invalid_image', 'No se pudo leer la imagen');
  }
  const { width, height } = image.bitmap;
  if (!width || !height || width * height > MAX_INPUT_PIXELS) {
    throw new UploadRejectedError('image_too_large', 'La imagen tiene demasiados píxeles');
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    image.scaleToFit(MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION);
  }
  // Lienzo nuevo solo con los píxeles: jpeg-js re-escribiría `bitmap.exifBuffer`
  // (EXIF/GPS original) al codificar. Fondo blanco porque JPEG no tiene alfa.
  const clean = new Jimp(image.bitmap.width, image.bitmap.height, 0xffffffff);
  clean.composite(image, 0, 0);
  delete (clean.bitmap as any).exifBuffer;
  clean.quality(JPEG_QUALITY);
  return clean.getBufferAsync(Jimp.MIME_JPEG);
};

const DANGEROUS_PDF_TOKENS = /\/(JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|OpenAction|RichMedia)(?![A-Za-z0-9])/;
const MAX_PDF_STREAMS = 5000;
const MAX_INFLATED_BYTES = 50 * 1024 * 1024;

/** Decodifica los escapes #xx de nombres PDF (/J#61vaScript -> /JavaScript). */
const decodeNameEscapes = (text: string): string => text.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

const containsDangerousToken = (latin1: string): boolean => DANGEROUS_PDF_TOKENS.test(decodeNameEscapes(latin1));

/** Busca tokens peligrosos en el PDF en crudo y dentro de cada stream Flate. */
export const findDangerousPdfContent = (buf: Buffer): boolean => {
  const raw = buf.toString('latin1');
  if (containsDangerousToken(raw)) return true;

  let inflatedTotal = 0;
  let count = 0;
  const re = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null && count < MAX_PDF_STREAMS) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    count++;
    const chunk = buf.subarray(start, end);
    try {
      const inflated = inflateSync(chunk, { maxOutputLength: MAX_INFLATED_BYTES });
      inflatedTotal += inflated.length;
      if (containsDangerousToken(inflated.toString('latin1'))) return true;
      if (inflatedTotal > MAX_INFLATED_BYTES) return true; // demasiado contenido comprimido: sospechoso
    } catch {
      // stream no Flate (imágenes DCT, etc.) o corrupto: se ignora
    }
    re.lastIndex = end;
  }
  return false;
};

export const validatePdf = async (buf: Buffer): Promise<void> => {
  if (buf.toString('latin1', 0, 5) !== '%PDF-') throw new UploadRejectedError('invalid_pdf', 'PDF inválido');
  if (findDangerousPdfContent(buf)) {
    throw new UploadRejectedError('pdf_active_content', 'El PDF contiene contenido activo (JavaScript, acciones o adjuntos) y no se acepta');
  }
  try {
    await PDFDocument.load(buf, { ignoreEncryption: false, updateMetadata: false });
  } catch (error) {
    const encrypted = /encrypt/i.test(String(error?.message ?? ''));
    throw new UploadRejectedError(
      encrypted ? 'pdf_encrypted' : 'invalid_pdf',
      encrypted ? 'El PDF está protegido con contraseña' : 'PDF inválido o dañado',
    );
  }
};

export interface ProcessedUpload {
  buffer: Buffer;
  mime: 'image/jpeg' | 'application/pdf';
}

/**
 * Valida y sanea un archivo. Lanza UploadRejectedError con un motivo estable
 * (too_large, unsupported_type, webp_not_supported, invalid_image,
 * image_too_large, invalid_pdf, pdf_active_content, pdf_encrypted).
 */
export const processUpload = async (buf: Buffer, opts: { allowPdf?: boolean } = {}): Promise<ProcessedUpload> => {
  if (!buf?.length) throw new UploadRejectedError('empty', 'Archivo vacío');
  if (buf.length > MAX_UPLOAD_BYTES) throw new UploadRejectedError('too_large', 'El archivo supera 10 MB');
  const type = await sniffFileType(buf);
  if (!type) throw new UploadRejectedError('unsupported_type', 'Tipo de archivo no permitido (JPEG, PNG, HEIC o PDF)');
  if (type === 'image/webp') {
    // No hay decodificador WebP en JS puro instalado (jimp 0.22 no lo soporta) y
    // sin re-codificar no se puede garantizar que no lleve payloads.
    throw new UploadRejectedError('webp_not_supported', 'Formato WebP no soportado: usa JPEG, PNG o HEIC');
  }
  if (type === 'application/pdf') {
    if (opts.allowPdf === false) throw new UploadRejectedError('unsupported_type', 'Para este documento se requiere una imagen');
    await validatePdf(buf);
    return { buffer: buf, mime: 'application/pdf' };
  }
  return { buffer: await reencodeImage(buf, type), mime: 'image/jpeg' };
};
