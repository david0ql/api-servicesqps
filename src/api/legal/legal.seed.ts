import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { LEGAL_SEED_DOCUMENTS, loadSeedDocument } from './legal-seed-data';
import { LegalService } from './legal.service';

/**
 * Seed idempotente: QPS-LEGAL-001 v1.0 EN/ES activos, requiresReacceptance=false
 * (los usuarios existentes no quedan bloqueados hasta que un admin lo active con
 * POST /admin/legal/documents/:id/activate { requiresReacceptance: true }).
 */
@Injectable()
export class LegalSeed implements OnApplicationBootstrap {
  private readonly logger = new Logger(LegalSeed.name);

  constructor(private readonly legalService: LegalService) {}

  async onApplicationBootstrap() {
    if (process.env.LEGAL_SEED_DISABLED === 'true') return;
    for (const d of LEGAL_SEED_DOCUMENTS) {
      try {
        const { html, title } = loadSeedDocument(d.file);
        const result = await this.legalService.seedDocument({
          code: d.code,
          version: d.version,
          language: d.language,
          title,
          html,
          effectiveDate: d.effectiveDate,
          issuedDate: d.issuedDate,
          requiresReacceptance: false,
        });
        if (result === 'created')
          this.logger.log(
            `Documento legal sembrado: ${d.code} v${d.version} ${d.language}`,
          );
      } catch (e) {
        this.logger.error(
          `No se pudo sembrar ${d.file}: ${(e as Error).message}`,
        );
      }
    }
  }
}
