import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Repository } from 'typeorm';

import envVars from '../../config/env';
import { CleanerApplicationsEntity } from '../../entities/cleaner_applications.entity';
import { OnboardingFilesEntity } from '../../entities/onboarding_files.entity';
import { OnboardingOtpsEntity } from '../../entities/onboarding_otps.entity';
import { OnboardingAuditService } from './onboarding-audit.service';
import { SecureFileStorageService } from './storage/secure-file-storage.service';
import { canTransition } from './status-machine';
import { ApplicationStatus } from './onboarding.constants';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Retención (cláusula 7 de QPS-LEGAL-001):
 *  - rejected / withdrawn: a los ONBOARDING_RETENTION_DAYS (90) de la decisión/retiro;
 *  - draft (y needs_changes abandonadas) sin actividad ONBOARDING_DRAFT_RETENTION_DAYS (30) / RETENTION_DAYS;
 * se purgan datos sensibles y archivos. Se conserva el mínimo legal: nombre,
 * fechas, estado e historial; las firmas legales (`legal_signatures`) no se tocan.
 */
@Injectable()
export class OnboardingRetentionService {
  private readonly logger = new Logger(OnboardingRetentionService.name);

  constructor(
    @InjectRepository(CleanerApplicationsEntity)
    private readonly applications: Repository<CleanerApplicationsEntity>,
    @InjectRepository(OnboardingFilesEntity)
    private readonly files: Repository<OnboardingFilesEntity>,
    @InjectRepository(OnboardingOtpsEntity)
    private readonly otps: Repository<OnboardingOtpsEntity>,
    private readonly storage: SecureFileStorageService,
    private readonly audit: OnboardingAuditService,
  ) { }

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'onboarding-retention', timeZone: 'America/New_York' })
  async run(now = new Date()) {
    try {
      const purged = await this.purgeExpired(now);
      const otps = await this.otps.delete({ createdAt: LessThan(new Date(now.getTime() - DAY_MS)) });
      if (purged || otps.affected) this.logger.log(`Retención onboarding: ${purged} solicitudes purgadas, ${otps.affected ?? 0} OTP borrados`);
    } catch (error) {
      this.logger.error(`Retención onboarding falló: ${error?.message}`);
    }
  }

  async purgeExpired(now = new Date()): Promise<number> {
    const decidedCutoff = new Date(now.getTime() - envVars.ONBOARDING_RETENTION_DAYS * DAY_MS);
    const draftCutoff = new Date(now.getTime() - envVars.ONBOARDING_DRAFT_RETENTION_DAYS * DAY_MS);

    const candidates = [
      ...(await this.applications.find({ where: { status: 'rejected', decidedAt: LessThan(decidedCutoff) }, select: ['id'] })),
      ...(await this.applications.find({ where: { status: 'withdrawn', withdrawnAt: LessThan(decidedCutoff) }, select: ['id'] })),
      ...(await this.applications.find({ where: { status: 'draft', lastActivityAt: LessThan(draftCutoff) }, select: ['id'] })),
      ...(await this.applications.find({ where: { status: 'draft', lastActivityAt: IsNull(), createdAt: LessThan(draftCutoff) }, select: ['id'] })),
      ...(await this.applications.find({ where: { status: 'needs_changes', lastActivityAt: LessThan(decidedCutoff) }, select: ['id'] })),
    ];
    let count = 0;
    for (const { id } of candidates) {
      try {
        await this.purgeApplication(id, now);
        count++;
      } catch (error) {
        this.logger.error(`No se pudo purgar la solicitud ${id}: ${error?.message}`);
      }
    }
    return count;
  }

  /** Borra datos sensibles y archivos; deja nombre, fechas y estado. */
  async purgeApplication(id: string, now = new Date()) {
    const app = await this.applications.findOne({ where: { id } });
    if (!app || !canTransition(app.status as ApplicationStatus, 'purge')) return;
    const files = await this.files.find({ where: { applicationId: id } });
    for (const f of files) await this.storage.remove(f.storagePath);
    if (files.length) await this.files.update({ id: In(files.map((f) => f.id)) }, { deletedAt: now });

    const steps = app.steps ?? {};
    const minimal = {
      language: steps.language,
      account: steps.account ? { complete: !!steps.account.complete, data: { firstName: app.firstName, lastName: app.lastName } } : undefined,
    };
    await this.applications.update(
      { id },
      {
        status: 'purged',
        purgedAt: now,
        sensitiveEnc: null,
        steps: JSON.parse(JSON.stringify(minimal)),
        email: null,
        phone: `+1******${String(app.phone ?? '').slice(-4)}`,
        startIp: null,
        startUserAgent: null,
        submitIp: null,
        submitUserAgent: null,
      },
    );
    await this.audit.log({ applicationId: id, actorType: 'system', action: 'purged', detail: { previousStatus: app.status, files: files.length } });
  }
}
