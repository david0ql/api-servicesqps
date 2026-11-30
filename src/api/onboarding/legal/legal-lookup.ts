import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { LEGAL_CONSENT_CODE, LEGAL_W9_CODES } from '../onboarding.constants';

/**
 * Integración con el módulo legal (otro agente/rama). El core solo necesita
 * saber si la solicitud firmó el consentimiento QPS-LEGAL-001 y el W-9.
 *
 * Token de inyección: LEGAL_SIGNATURE_LOOKUP (onboarding.constants.ts).
 * El módulo legal puede reemplazar esta implementación por la suya.
 */
export interface LegalSignatureLookup {
  hasValidConsent(applicationId: string): Promise<boolean>;
  hasW9(applicationId: string): Promise<boolean>;
  /** Opcionales (la implementación por defecto los resuelve por SQL). */
  getConsentInfo?(applicationId: string): Promise<{ signatureId: string; version: string | null; signedAt: Date | string | null } | null>;
  getW9Info?(applicationId: string): Promise<{ documentId: string } | null>;
  /** Al aprobar: asocia las firmas de la solicitud al usuario creado. */
  linkSignaturesToUser?(applicationId: string, userId: string): Promise<void>;
}

/**
 * Proveedor opcional de documentos legales pendientes para GET /me/onboarding.
 * Token: PENDING_LEGAL_PROVIDER. Se resuelve con ModuleRef (strict:false), así
 * que basta con que el módulo legal lo registre como provider.
 */
export interface PendingLegalProvider {
  getPendingForUser(userId: string, language?: string): Promise<unknown[]>;
}

const isMissingTable = (error: any) =>
  error?.code === 'ER_NO_SUCH_TABLE' || error?.errno === 1146 || /doesn't exist|no such table/i.test(String(error?.message ?? ''));

/** Implementación por defecto: SQL crudo sobre `legal_signatures` (application_id, code). */
@Injectable()
export class SqlLegalSignatureLookup implements LegalSignatureLookup {
  private readonly logger = new Logger(SqlLegalSignatureLookup.name);
  private warned = false;

  constructor(private readonly dataSource: DataSource) { }

  private async latest(applicationId: string, codes: string[]): Promise<Record<string, any> | null> {
    try {
      const placeholders = codes.map(() => '?').join(', ');
      const rows = await this.dataSource.query(
        `SELECT * FROM legal_signatures WHERE application_id = ? AND code IN (${placeholders}) ORDER BY id DESC LIMIT 1`,
        [applicationId, ...codes],
      );
      return rows?.[0] ?? null;
    } catch (error) {
      if (!this.warned) {
        this.warned = true;
        this.logger.warn(
          isMissingTable(error)
            ? 'Tabla legal_signatures aún no existe: consentimiento/W-9 se consideran no firmados.'
            : `No se pudo consultar legal_signatures: ${error?.code ?? error?.message}`,
        );
      }
      return null;
    }
  }

  async hasValidConsent(applicationId: string): Promise<boolean> {
    return !!(await this.latest(applicationId, [LEGAL_CONSENT_CODE]));
  }

  async hasW9(applicationId: string): Promise<boolean> {
    const row = await this.latest(applicationId, LEGAL_W9_CODES);
    if (!row) return false;
    // Si los datos del W-9 cambiaron después de firmar, la firma ya no cubre lo enviado.
    try {
      const [app] = await this.dataSource.query('SELECT steps FROM cleaner_applications WHERE id = ?', [applicationId]);
      const steps = typeof app?.steps === 'string' ? JSON.parse(app.steps) : app?.steps;
      const changedAt = steps?.w9?.dataChangedAt ? new Date(steps.w9.dataChangedAt).getTime() : 0;
      const signedAt = new Date(row.signed_at ?? row.signedAt ?? row.created_at).getTime();
      return !changedAt || signedAt >= changedAt;
    } catch {
      return true;
    }
  }

  async getConsentInfo(applicationId: string) {
    const row = await this.latest(applicationId, [LEGAL_CONSENT_CODE]);
    if (!row) return null;
    return {
      signatureId: String(row.id),
      version: row.version ?? null,
      signedAt: row.signed_at ?? row.signedAt ?? row.created_at ?? null,
    };
  }

  async getW9Info(applicationId: string) {
    const row = await this.latest(applicationId, LEGAL_W9_CODES);
    return row ? { documentId: String(row.id) } : null;
  }

  async linkSignaturesToUser(applicationId: string, userId: string): Promise<void> {
    try {
      await this.dataSource.query('UPDATE legal_signatures SET user_id = ? WHERE application_id = ? AND user_id IS NULL', [userId, applicationId]);
    } catch (error) {
      this.logger.warn(`No se pudieron asociar las firmas legales al usuario: ${error?.code ?? error?.message}`);
    }
  }
}
