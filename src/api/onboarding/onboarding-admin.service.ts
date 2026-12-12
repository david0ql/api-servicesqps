import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { IsNull, Repository } from 'typeorm';
import type { Response } from 'express';

import envVars from '../../config/env';
import { PageDto } from '../../dto/page.dto';
import { PageMetaDto } from '../../dto/page-meta.dto';
import { ROLE_CLEANER, ROLE_SUPER_ADMIN } from '../../constants/roles';
import { CleanerApplicationsEntity } from '../../entities/cleaner_applications.entity';
import { OnboardingFilesEntity } from '../../entities/onboarding_files.entity';
import { UsersEntity } from '../../entities/users.entity';
import {
  ApplicationStatus,
  LEGAL_SIGNATURE_LOOKUP,
  RevealableField,
  SENSITIVE_FILE_KINDS,
  STEP_KEYS,
  USER_ONBOARDING_TRAINING_PENDING,
} from './onboarding.constants';
import { LegalSignatureLookup } from './legal/legal-lookup';
import { OnboardingAuditService, RequestMeta } from './onboarding-audit.service';
import { OnboardingNotifyService } from './onboarding-notify.service';
import { lang, msgAndroidReady, msgApproved, msgApprovedAndroid, msgInReview, msgNeedsChanges, msgRejected, withWelcome } from './onboarding-messages';
import { OnboardingService } from './onboarding.service';
import { ApplicationAction, nextStatus } from './status-machine';
import { SecureFileStorageService } from './storage/secure-file-storage.service';
import { generateTempPassword } from './temp-password.util';
import { AppDownloadCodesService } from './app-download-codes.service';
import { ageOn, formatTaxId, isIsoDate, sanitizeText } from './validators/us-validators';
import { AdminListApplicationsDto } from './dto/admin.dto';

/** Pasos sobre los que el revisor puede pedir correcciones. */
const CHANGEABLE_STEPS = STEP_KEYS.filter((k) => k !== 'review' && k !== 'language');

/** Ficha de la app en Google Play (solo abre para las cuentas agregadas). */
const DEFAULT_ANDROID_URL = 'https://play.google.com/store/apps/details?id=com.nordikhat.servicesqps';

export const detectPlatform = (userAgent?: string | null): 'ios' | 'android' | null => {
  if (/android/i.test(userAgent ?? '')) return 'android';
  if (/iphone|ipad|ipod/i.test(userAgent ?? '')) return 'ios';
  return null;
};

@Injectable()
export class OnboardingAdminService {
  private readonly logger = new Logger(OnboardingAdminService.name);

  constructor(
    @InjectRepository(CleanerApplicationsEntity)
    private readonly applications: Repository<CleanerApplicationsEntity>,
    @InjectRepository(OnboardingFilesEntity)
    private readonly files: Repository<OnboardingFilesEntity>,
    @InjectRepository(UsersEntity)
    private readonly users: Repository<UsersEntity>,
    private readonly onboarding: OnboardingService,
    private readonly storage: SecureFileStorageService,
    private readonly audit: OnboardingAuditService,
    private readonly notify: OnboardingNotifyService,
    @Inject(LEGAL_SIGNATURE_LOOKUP)
    private readonly legal: LegalSignatureLookup,
    private readonly downloadCodes: AppDownloadCodesService,
  ) { }

  private async load(id: string): Promise<CleanerApplicationsEntity> {
    if (!/^\d+$/.test(String(id))) throw new NotFoundException('Application not found');
    const app = await this.applications.findOne({ where: { id } });
    if (!app) throw new NotFoundException('Application not found');
    return app;
  }

  private transition(app: CleanerApplicationsEntity, action: ApplicationAction): ApplicationStatus {
    try {
      return nextStatus(app.status as ApplicationStatus, action);
    } catch {
      throw new ConflictException({ statusCode: 409, code: 'INVALID_STATUS', message: `Cannot ${action} an application in status ${app.status}` });
    }
  }

  async list(query: AdminListApplicationsDto) {
    const qb = this.applications.createQueryBuilder('a');
    if (query.status) qb.andWhere('a.status = :status', { status: query.status });
    else qb.andWhere('a.status <> :purged', { purged: 'purged' });
    const search = query.search?.trim();
    if (search) {
      const digits = search.replace(/\D/g, '');
      const params: Record<string, string> = { s: `%${search}%` };
      const ors = ['a.first_name LIKE :s', 'a.last_name LIKE :s', 'a.email LIKE :s', "CONCAT(a.first_name, ' ', a.last_name) LIKE :s"];
      if (digits.length >= 3) {
        ors.push('a.phone LIKE :d');
        params.d = `%${digits}%`;
      }
      if (/^\d+$/.test(search)) {
        ors.push('a.id = :id');
        params.id = search;
      }
      qb.andWhere(`(${ors.join(' OR ')})`, params);
    }
    qb.orderBy('a.id', query.order === 'ASC' ? 'ASC' : 'DESC').skip(query.skip).take(query.take);
    const [rows, totalCount] = await qb.getManyAndCount();
    const data = rows.map((a) => ({
      id: a.id,
      status: a.status,
      language: a.language,
      firstName: a.firstName,
      lastName: a.lastName,
      email: a.email,
      phone: a.phone,
      userId: a.userId,
      stepsComplete: Object.values(a.steps ?? {}).filter((s: any) => s?.complete).length,
      createdAt: a.createdAt,
      submittedAt: a.submittedAt,
      decidedAt: a.decidedAt,
      lastActivityAt: a.lastActivityAt,
    }));
    return new PageDto(data, new PageMetaDto({ pageOptionsDto: query, totalCount }));
  }

  /**
   * Chequeos derivados de datos cifrados que el revisor necesita sin revelarlos
   * (no se expone la fecha de nacimiento, solo la edad y si es mayor de edad).
   */
  private async identityChecks(app: CleanerApplicationsEntity): Promise<{ age: number | null; isAdult: boolean | null }> {
    if (app.status === 'purged') return { age: null, isAdult: null };
    try {
      const { dateOfBirth } = await this.onboarding.getSensitive(app.id);
      if (!dateOfBirth || !isIsoDate(dateOfBirth)) return { age: null, isAdult: null };
      const age = ageOn(dateOfBirth);
      return { age, isAdult: age >= 18 };
    } catch {
      return { age: null, isAdult: null };
    }
  }

  async detail(id: string, viewer: UsersEntity) {
    const app = await this.load(id);
    const [view, identityChecks] = await Promise.all([this.onboarding.buildView(app), this.identityChecks(app)]);
    const restricted = String(viewer?.roleId) !== ROLE_SUPER_ADMIN;
    return {
      ...view,
      files: view.files.map((f) => ({
        fileId: f.fileId,
        kind: f.kind,
        mime: f.mime,
        size: f.size,
        createdAt: f.createdAt,
        // El admin descarga con su JWT (queda en auditoría); no se exponen URLs firmadas.
        url: `/admin/onboarding/files/${f.fileId}`,
        restricted: restricted && SENSITIVE_FILE_KINDS.includes(f.kind as any),
      })),
      applicant: {
        firstName: app.firstName,
        lastName: app.lastName,
        email: app.email,
        phone: app.phone,
      },
      userId: app.userId,
      reviewerUserId: app.reviewerUserId,
      reviewNotes: app.reviewNotes,
      createdAt: app.createdAt,
      reviewStartedAt: app.reviewStartedAt,
      withdrawnAt: app.withdrawnAt,
      purgedAt: app.purgedAt,
      lastActivityAt: app.lastActivityAt,
      startIp: app.startIp,
      submitIp: app.submitIp,
      identityChecks,
      devicePlatform: app.devicePlatform ?? null,
      /** Lo que eligió la cleaner o, si no, el navegador con que se registró; el admin lo confirma. */
      detectedPlatform: app.devicePlatform ?? detectPlatform(app.submitUserAgent ?? app.startUserAgent),
      /** Celular desde el que llenó el registro: si no coincide con el que marcó, la web avisa. */
      browserPlatform: detectPlatform(app.submitUserAgent ?? app.startUserAgent),
      androidAccess: app.androidAccess ?? null,
      androidAddedAt: app.androidAddedAt ?? null,
      androidDownloadUrl: app.androidDownloadUrl ?? (app.androidAccess === 'pending' ? await this.suggestedAndroidUrl() : null),
    };
  }

  async reveal(id: string, field: RevealableField, reason: string, actor: UsersEntity, meta: RequestMeta) {
    if (String(actor?.roleId) !== ROLE_SUPER_ADMIN) throw new ForbiddenException('Not allowed');
    const app = await this.load(id);
    if (app.status === 'purged') throw new ConflictException({ statusCode: 409, code: 'PURGED', message: 'Sensitive data was purged' });
    const sensitive = await this.onboarding.getSensitive(app.id);
    let value: string | null = null;
    if (field === 'ssn') value = sensitive.taxId ? formatTaxId((app.steps?.ssn?.data?.taxIdType ?? 'ssn') as any, sensitive.taxId) : null;
    if (field === 'accountNumber') value = sensitive.accountNumber ?? null;
    if (field === 'routingNumber') value = sensitive.routingNumber ?? null;
    if (field === 'idNumber') value = sensitive.idNumber ?? null;
    await this.audit.log({
      applicationId: app.id,
      actorType: 'admin',
      actorUserId: actor.id,
      action: 'reveal',
      detail: { field, reason: sanitizeText(reason, 300), found: value !== null },
      meta,
    });
    if (value === null) throw new NotFoundException('Field not provided');
    return { field, value };
  }

  async downloadFile(fileId: string, actor: UsersEntity, meta: RequestMeta, res: Response) {
    const file = await this.files.findOne({ where: { id: fileId, deletedAt: IsNull() } });
    if (!file) throw new NotFoundException('File not found');
    if (String(actor?.roleId) !== ROLE_SUPER_ADMIN && SENSITIVE_FILE_KINDS.includes(file.kind as any)) {
      throw new ForbiddenException('Not allowed');
    }
    await this.audit.log({
      applicationId: file.applicationId,
      actorType: 'admin',
      actorUserId: actor.id,
      action: 'file_viewed',
      detail: { fileId, kind: file.kind },
      meta,
    });
    const plain = await this.storage.read(file.storagePath);
    this.storage.sendFile(res, plain, file.mime, `application-${file.applicationId}-${file.kind}.${file.mime === 'application/pdf' ? 'pdf' : 'jpg'}`);
  }

  async startReview(id: string, actor: UsersEntity, meta: RequestMeta) {
    const app = await this.load(id);
    const to = this.transition(app, 'start_review');
    await this.applications.update({ id: app.id }, { status: to, reviewStartedAt: new Date(), reviewerUserId: actor.id });
    await this.audit.log({ applicationId: app.id, actorType: 'admin', actorUserId: actor.id, action: 'start_review', meta });
    this.notify.sendInBackground(app.phone, msgInReview(lang(app.language)), 'in_review');
    return this.detail(app.id, actor);
  }

  async reject(id: string, reason: string, actor: UsersEntity, meta: RequestMeta) {
    const app = await this.load(id);
    const to = this.transition(app, 'reject');
    const clean = sanitizeText(reason, 500);
    if (!clean) throw new BadRequestException('Reason is required');
    await this.applications.update({ id: app.id }, { status: to, decidedAt: new Date(), rejectionReason: clean, reviewerUserId: actor.id });
    await this.audit.log({ applicationId: app.id, actorType: 'admin', actorUserId: actor.id, action: 'rejected', detail: { reason: clean }, meta });
    this.notify.sendInBackground(app.phone, msgRejected(lang(app.language), clean), 'rejected');
    return this.detail(app.id, actor);
  }

  async requestChanges(id: string, changeRequests: Array<{ step: string; note: string }>, actor: UsersEntity, meta: RequestMeta) {
    const app = await this.load(id);
    const to = this.transition(app, 'request_changes');
    const clean = (changeRequests ?? [])
      .map((c) => ({ step: String(c?.step ?? ''), note: sanitizeText(c?.note, 500) ?? '' }))
      .filter((c) => CHANGEABLE_STEPS.includes(c.step as any));
    if (!clean.length) throw new BadRequestException('At least one valid change request is required');
    // Los pasos señalados vuelven a quedar incompletos para que el aspirante los revise.
    const steps = { ...(app.steps ?? {}) };
    for (const c of clean) {
      if (steps[c.step]) steps[c.step] = { ...steps[c.step], complete: false };
    }
    await this.applications.update({ id: app.id }, { status: to, changeRequests: clean, steps, reviewerUserId: actor.id, lastActivityAt: new Date() });
    await this.audit.log({ applicationId: app.id, actorType: 'admin', actorUserId: actor.id, action: 'changes_requested', detail: { changeRequests: clean }, meta });
    this.notify.sendInBackground(app.phone, msgNeedsChanges(lang(app.language), clean.map((c) => c.step), this.notify.statusLink()), 'needs_changes');
    return this.detail(app.id, actor);
  }

  async approve(id: string, dto: { username?: string; notes?: string; platform?: 'ios' | 'android'; welcome?: string }, actor: UsersEntity, meta: RequestMeta) {
    const app = await this.load(id);
    const to = this.transition(app, 'approve');
    if (app.userId) throw new ConflictException({ statusCode: 409, code: 'ALREADY_LINKED', message: 'Application already has a user' });

    const username = String(dto?.username ?? app.email ?? '').trim().toLowerCase();
    if (!/^[a-z0-9@._+-]{3,75}$/.test(username)) {
      throw new BadRequestException({ statusCode: 400, code: 'INVALID_USERNAME', message: 'A valid username (3-75 chars) is required' });
    }
    const taken = await this.users
      .createQueryBuilder('u')
      .where('LOWER(u.email) = :username', { username })
      .getCount();
    if (taken) throw new ConflictException({ statusCode: 409, code: 'USERNAME_TAKEN', message: 'Username already in use' });

    const isAndroid = dto?.platform === 'android';
    const welcome = dto?.welcome === undefined ? undefined : sanitizeText(dto.welcome, 300) ?? '';
    const tempPassword = generateTempPassword();
    const fullName = [app.firstName, app.lastName].filter(Boolean).join(' ').slice(0, 45) || username.slice(0, 45);
    const user = await this.users.save(
      this.users.create({
        name: fullName,
        email: username,
        phoneNumber: app.phone,
        roleId: ROLE_CLEANER,
        password: await bcrypt.hash(tempPassword, 10),
        token: '',
        isActive: true,
        mustChangePassword: true,
        onboardingStatus: USER_ONBOARDING_TRAINING_PENDING,
      }),
    );

    // Foto de perfil: copia cifrada (nueva) en la carpeta del usuario.
    const photo = await this.files.findOne({ where: { applicationId: app.id, kind: 'profile_photo', deletedAt: IsNull() }, order: { createdAt: 'DESC' } });
    if (photo) {
      try {
        const copy = await this.storage.copy(photo.storagePath, `users/${user.id}`, photo.mime);
        await this.users.update({ id: user.id }, { profilePhotoPath: copy.storagePath });
      } catch (error) {
        this.logger.error(`No se pudo copiar la foto de perfil de la solicitud ${app.id}: ${error?.message}`);
      }
    }

    await this.applications.update(
      { id: app.id },
      {
        status: to,
        userId: user.id,
        decidedAt: new Date(),
        reviewerUserId: actor.id,
        reviewNotes: sanitizeText(dto?.notes, 1000),
        changeRequests: [],
        devicePlatform: dto?.platform ?? app.devicePlatform ?? null,
        androidAccess: isAndroid ? 'pending' : null,
      },
    );
    if (this.legal.linkSignaturesToUser) await this.legal.linkSignaturesToUser(app.id, user.id);
    await this.audit.log({ applicationId: app.id, actorType: 'admin', actorUserId: actor.id, action: 'approved', detail: { userId: user.id, username, ...(dto?.platform ? { platform: dto.platform } : {}) }, meta });
    // Link para instalar la app: iPhone con un código de Apple de un solo uso
    // (uno por cleaner) y, si está configurado, el link de Android.
    // Android: no se gasta código de Apple; el link sale con "Usuaria agregada".
    if (isAndroid) {
      this.notify.sendInBackground(app.phone, withWelcome(lang(app.language), msgApprovedAndroid(lang(app.language), username, tempPassword), welcome), 'approved');
      return {
        application: await this.detail(app.id, actor),
        user: { id: user.id, username, name: fullName },
        temporaryPassword: tempPassword,
        download: { iosUrl: null, androidUrl: null, iosCodesRemaining: null, noCodesLeft: false, androidPending: true },
      };
    }
    let iosDownload: Awaited<ReturnType<AppDownloadCodesService['assign']>> = null;
    try {
      iosDownload = await this.downloadCodes.assign(app.id, user.id);
    } catch (error) {
      this.logger.error(`No se pudo asignar código de descarga a la solicitud ${app.id}: ${error?.message}`);
    }
    const iosUrl = iosDownload?.url ?? (envVars.ONBOARDING_APP_DOWNLOAD_URL || null);
    const androidUrl = process.env.ONBOARDING_ANDROID_DOWNLOAD_URL || null;
    this.notify.sendInBackground(app.phone, withWelcome(lang(app.language), msgApproved(lang(app.language), username, tempPassword, iosUrl, androidUrl), welcome), 'approved');

    return {
      application: await this.detail(app.id, actor),
      user: { id: user.id, username, name: fullName },
      // Se devuelve UNA vez para que el admin la pueda dar; no se guarda en claro.
      temporaryPassword: tempPassword,
      download: {
        iosUrl,
        androidUrl,
        /** Códigos de iPhone que quedan (null si no se pudo consultar). */
        iosCodesRemaining: iosDownload?.remaining ?? null,
        noCodesLeft: !iosDownload,
        androidPending: false,
      },
    };
  }

  private assertApproved(app: CleanerApplicationsEntity) {
    if (app.status !== 'approved' || !app.userId) {
      throw new ConflictException({ statusCode: 409, code: 'NOT_APPROVED', message: 'Application is not approved' });
    }
  }

  async androidPending(id: string, actor: UsersEntity, meta: RequestMeta) {
    const app = await this.load(id);
    this.assertApproved(app);
    if (!app.androidAccess) {
      await this.applications.update({ id: app.id }, { devicePlatform: 'android', androidAccess: 'pending' });
      await this.audit.log({ applicationId: app.id, actorType: 'admin', actorUserId: actor.id, action: 'android_pending', meta });
    }
    return this.detail(app.id, actor);
  }

  async androidAdded(id: string, downloadUrl: string, actor: UsersEntity, meta: RequestMeta) {
    const app = await this.load(id);
    this.assertApproved(app);
    if (app.androidAccess !== 'pending') {
      throw new ConflictException({ statusCode: 409, code: 'ANDROID_NOT_PENDING', message: 'Android access is not pending' });
    }
    const user = await this.users.findOne({ where: { id: app.userId }, select: ['id', 'email'] });
    // Condicionado a 'pending': un doble clic no manda dos SMS.
    const updated = await this.applications.update(
      { id: app.id, androidAccess: 'pending' },
      { androidAccess: 'added', androidAddedAt: new Date(), androidDownloadUrl: downloadUrl },
    );
    if (updated?.affected !== 0) {
      await this.audit.log({ applicationId: app.id, actorType: 'admin', actorUserId: actor.id, action: 'android_added', detail: { downloadUrl }, meta });
      this.notify.sendInBackground(app.phone, msgAndroidReady(lang(app.language), user?.email ?? app.email ?? '', downloadUrl), 'android_ready');
    }
    return this.detail(app.id, actor);
  }

  /** Último link de Google Play usado (o el de la configuración), para no volver a escribirlo. */
  private async suggestedAndroidUrl(): Promise<string> {
    if (process.env.ONBOARDING_ANDROID_DOWNLOAD_URL) return process.env.ONBOARDING_ANDROID_DOWNLOAD_URL;
    const last = await this.applications.findOne({ where: { androidAccess: 'added' }, order: { androidAddedAt: 'DESC' } });
    return last?.androidDownloadUrl ?? DEFAULT_ANDROID_URL;
  }

  auditLog(applicationId?: string) {
    if (applicationId && !/^\d+$/.test(applicationId)) throw new BadRequestException('Invalid applicationId');
    return this.audit.list(applicationId);
  }
}
