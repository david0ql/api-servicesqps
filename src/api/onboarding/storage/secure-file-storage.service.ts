import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'path';
import type { Response } from 'express';

import envVars from '../../../config/env';
import { decryptBuffer, encryptBuffer } from '../../../common/crypto/field-crypto';
import { ProcessedUpload, processUpload } from './file-processing';
import { PREVIEW_URL_TTL_SEC, createUrlSignature, verifyUrlSignature } from './signed-url';

export interface StoredFile {
  id: string;
  storagePath: string;
  sha256: string;
  size: number;
  mime: string;
}

/**
 * Almacenamiento cifrado (AES-256-GCM) fuera del `uploads/` público.
 * Directorio: ONBOARDING_STORAGE_DIR o `<cwd>/secure-storage` (NO se sirve
 * estáticamente). Nombres en disco: uuid aleatorio, nunca el nombre original.
 *
 * Exportado por OnboardingModule para que el módulo legal guarde sus PDFs igual.
 */
@Injectable()
export class SecureFileStorageService {
  private readonly logger = new Logger(SecureFileStorageService.name);

  rootDir(): string {
    const configured = (envVars.ONBOARDING_STORAGE_DIR ?? '').trim();
    return resolve(configured ? (isAbsolute(configured) ? configured : join(process.cwd(), configured)) : join(process.cwd(), 'secure-storage'));
  }

  /** Ruta absoluta segura (impide salir del directorio raíz). */
  private absolutePath(storagePath: string): string {
    const root = this.rootDir();
    const full = resolve(root, normalize(storagePath));
    if (full !== root && !full.startsWith(root + sep)) throw new Error('Ruta de almacenamiento inválida');
    return full;
  }

  /** Valida/sanea con processUpload y guarda cifrado. */
  async storeUpload(buf: Buffer, folder: string, opts: { allowPdf?: boolean } = {}): Promise<StoredFile> {
    const processed: ProcessedUpload = await processUpload(buf, opts);
    return this.storeBuffer(processed.buffer, folder, processed.mime);
  }

  /** Guarda cifrado un buffer ya generado/validado (p. ej. PDFs firmados). */
  async storeBuffer(plain: Buffer, folder: string, mime: string): Promise<StoredFile> {
    const id = randomUUID();
    const safeFolder = String(folder).replace(/[^A-Za-z0-9_/-]/g, '').replace(/\.\.+/g, '');
    const storagePath = `${safeFolder}/${id}.bin`;
    const full = this.absolutePath(storagePath);
    await fs.mkdir(dirname(full), { recursive: true, mode: 0o700 });
    await fs.writeFile(full, encryptBuffer(plain), { mode: 0o600 });
    return {
      id,
      storagePath,
      sha256: createHash('sha256').update(plain).digest('hex'),
      size: plain.length,
      mime,
    };
  }

  async read(storagePath: string): Promise<Buffer> {
    return decryptBuffer(await fs.readFile(this.absolutePath(storagePath)));
  }

  /** Copia (re-cifrando con IV nuevo) a otra carpeta. */
  async copy(storagePath: string, folder: string, mime: string): Promise<StoredFile> {
    return this.storeBuffer(await this.read(storagePath), folder, mime);
  }

  async remove(storagePath: string): Promise<void> {
    try {
      await fs.unlink(this.absolutePath(storagePath));
    } catch (error) {
      if (error?.code !== 'ENOENT') this.logger.warn(`No se pudo borrar un archivo seguro: ${error.code ?? error.message}`);
    }
  }

  signedQuery(resourceId: string, ttlSec = PREVIEW_URL_TTL_SEC, scope = 'file'): string {
    const { exp, sig } = createUrlSignature(resourceId, ttlSec, scope);
    return `exp=${exp}&sig=${encodeURIComponent(sig)}`;
  }

  verifySignature(resourceId: string, exp: unknown, sig: unknown, scope = 'file'): boolean {
    return verifyUrlSignature(resourceId, exp, sig, scope);
  }

  /** Base pública del API para armar URLs absolutas. */
  publicBaseUrl(): string {
    const base = (envVars.ONBOARDING_API_PUBLIC_URL || envVars.REPORTS_PUBLIC_BASE_URL || '').trim();
    return base.replace(/\/+$/, '');
  }

  /**
   * Envía un archivo descifrado con cabeceras defensivas. Imágenes (siempre
   * re-codificadas) inline; PDFs y cualquier otra cosa como attachment.
   */
  sendFile(res: Response, plain: Buffer, mime: string, downloadName: string) {
    const inline = mime === 'image/jpeg' || mime === 'image/png';
    const safeName = downloadName.replace(/[^A-Za-z0-9._-]/g, '_');
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', String(plain.length));
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.end(plain);
  }
}
