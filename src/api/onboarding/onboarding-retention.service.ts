import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Repository } from 'typeorm';

import envVars from '../../config/env';
import { CleanerApplicationsEntity } from '../../entities/cleaner_applications.entity';
import { OnboardingFilesEntity } from '../../entities/onboarding_files.entity';
import { OnboardingOtpsEntity } from '../../entities/onboarding_otps.entity';
import { UsersEntity } from '../../entities/users.entity';
import { ROLE_CLEANER } from '../../constants/roles';
import { OnboardingAuditService, RequestMeta } from './onboarding-audit.service';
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
    @InjectRepository(UsersEntity)
    private readonly users: Repository<UsersEntity>,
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

  /**
   * Eliminar desde la web (super admin): pruebas, rechazados o abandonados.
   * Borra datos y archivos y la saca de la lista. Si ya tenía usuario, también
   * lo borra para que la persona pueda registrarse de cero, pero solo si nunca
   * trabajó: con servicios o chats hay historial, pagos e impuestos detrás.
   * Como en la purga, quedan el historial y los documentos legales firmados.
   */
  async deleteByAdmin(id: string, actor: Pick<UsersEntity, 'id'>, meta: RequestMeta) {
    const app = /^\d+$/.test(String(id)) ? await this.applications.findOne({ where: { id } }) : null;
    if (!app || app.status === 'purged') throw new NotFoundException('Application not found');

    const user = app.userId ? await this.users.findOne({ where: { id: app.userId } }) : null;
    if (user) {
      if (String(user.roleId) !== ROLE_CLEANER || (await this.hasActivity(user.id))) {
        throw new ConflictException({
          statusCode: 409,
          code: 'USER_HAS_ACTIVITY',
          message: 'No se puede eliminar: esta persona ya tiene servicios o mensajes en el sistema. Desactívala desde Usuarios.',
        });
      }
      await this.users.delete({ id: user.id });
      if (user.profilePhotoPath) await this.storage.remove(user.profilePhotoPath).catch(() => undefined);
    }
    await this.purgeApplication(app.id, new Date(), true);
    if (app.userId) await this.applications.update({ id: app.id }, { userId: null });
    await this.audit.log({
      applicationId: app.id,
      actorType: 'admin',
      actorUserId: actor.id,
      action: 'deleted',
      detail: { previousStatus: app.status, deletedUserId: user?.id ?? null },
      meta,
    });
    return { id: app.id, deleted: true, userDeleted: !!user };
  }

  private async hasActivity(userId: string): Promise<boolean> {
    const [row] = await this.users.query(
      `SELECT EXISTS(SELECT 1 FROM services WHERE user_id = ? OR qa_user_id = ?)
        OR EXISTS(SELECT 1 FROM recurring_services WHERE user_id = ?)
        OR EXISTS(SELECT 1 FROM service_chat_messages WHERE user_id = ?)
        OR EXISTS(SELECT 1 FROM office_chat_messages WHERE sender_id = ?) AS used`,
      [userId, userId, userId, userId, userId],
    );
    return Number(row?.used) === 1;
  }

  /** Borra datos sensibles y archivos; deja nombre, fechas y estado. */
  async purgeApplication(id: string, now = new Date(), force = false) {
    const app = await this.applications.findOne({ where: { id } });
    if (!app || (!force && !canTransition(app.status as ApplicationStatus, 'purge'))) return;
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
