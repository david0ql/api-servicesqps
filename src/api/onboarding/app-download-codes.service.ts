import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { AppDownloadCodesEntity } from '../../entities/app_download_codes.entity';

/** Avisar cuando queden pocos códigos para pedirle más a Apple. */
export const LOW_DOWNLOAD_CODES = 5;

export interface AssignedDownloadCode {
  url: string;
  code: string;
  /** Códigos libres que quedan después de este. */
  remaining: number;
}

@Injectable()
export class AppDownloadCodesService {
  private readonly logger = new Logger(AppDownloadCodesService.name);

  constructor(
    @InjectRepository(AppDownloadCodesEntity)
    private readonly codes: Repository<AppDownloadCodesEntity>,
  ) {}

  remaining(platform = 'ios'): Promise<number> {
    return this.codes.count({ where: { platform, assignedAt: IsNull() } });
  }

  /**
   * Asigna (una sola vez) el siguiente código libre a la solicitud. Si la
   * solicitud ya tenía uno, devuelve ese mismo. null = no quedan códigos.
   * El UPDATE ... WHERE assigned_at IS NULL LIMIT 1 evita que dos
   * aprobaciones simultáneas se lleven el mismo código.
   */
  async assign(applicationId: string, userId: string, platform = 'ios'): Promise<AssignedDownloadCode | null> {
    let row = await this.codes.findOne({ where: { assignedApplicationId: applicationId, platform } });
    if (!row) {
      await this.codes.query(
        `UPDATE app_download_codes SET assigned_application_id = ?, assigned_user_id = ?, assigned_at = NOW()
         WHERE assigned_at IS NULL AND platform = ? ORDER BY id LIMIT 1`,
        [applicationId, userId, platform],
      );
      row = await this.codes.findOne({ where: { assignedApplicationId: applicationId, platform } });
    }
    const remaining = await this.remaining(platform);
    if (!row) {
      this.logger.warn(`No quedan códigos de descarga (${platform}) para la solicitud ${applicationId}.`);
      return null;
    }
    if (remaining <= LOW_DOWNLOAD_CODES) {
      this.logger.warn(`Quedan ${remaining} códigos de descarga (${platform}). Hay que pedir más a Apple.`);
    }
    return { url: row.url, code: row.code, remaining };
  }
}
