import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import type { Response } from 'express';

import envVars from '../../config/env';
import { decryptField, encryptField } from '../../common/crypto/field-crypto';
import { CleanerApplicationsEntity } from '../../entities/cleaner_applications.entity';
import { OnboardingFilesEntity } from '../../entities/onboarding_files.entity';
import {
  ApplicationStatus,
  EDITABLE_STATUSES,
  EDITABLE_STEPS,
  FILE_KIND_LIMITS,
  FileKind,
  LEGAL_SIGNATURE_LOOKUP,
  OPEN_STATUSES,
  REQUIRED_DATA_STEPS,
  STEPS_REQUIRING_CONSENT,
  STEP_KEYS,
  StepKey,
} from './onboarding.constants';
import { ApplicantTokenService } from './auth/applicant-token.service';
import { OtpService, TooManyRequestsException } from './auth/otp.service';
import { SlidingWindowLimiter } from './auth/rate-limiter';
import { LegalSignatureLookup } from './legal/legal-lookup';
import { OnboardingAuditService, RequestMeta } from './onboarding-audit.service';
import { OnboardingNotifyService } from './onboarding-notify.service';
import { lang, msgOtp, msgSubmitted, msgWithdrawn, msgAdminNewApplication } from './onboarding-messages';
import { nextStatus } from './status-machine';
import { SecureFileStorageService } from './storage/secure-file-storage.service';
import { UploadRejectedError } from './storage/file-processing';
import {
  FieldErrors,
  SensitiveData,
  StepContext,
  applyStepPatch,
  effectiveW9Tin,
  validateStepComplete,
} from './validators/step-validation';
import { normalizeUsPhone, sanitizeText } from './validators/us-validators';

export interface StepView {
  complete: boolean;
  data: Record<string, any>;
  errors?: FieldErrors;
}

export interface FileView {
  fileId: string;
  kind: string;
  mime: string;
  size: number;
  previewUrl: string;
  createdAt?: Date;
}

export interface ApplicationView {
  id: string;
  status: string;
  language: string;
  devicePlatform: string | null;
  currentStep: StepKey;
  steps: Record<StepKey, StepView>;
  files: FileView[];
  consent: { signed: boolean; signatureId?: string; version?: string | null; signedAt?: Date | string | null };
  w9: { signed: boolean; documentId?: string };
  changeRequests: Array<{ step: string; note: string }>;
  submittedAt?: Date | null;
  decidedAt?: Date | null;
  rejectionReason?: string | null;
}

/** Tipos de archivo que admiten PDF (el resto solo imagen). */
const PDF_ALLOWED_KINDS: FileKind[] = ['ssn_card', 'work_permit', 'bank_proof'];

/** Pasos cuya completitud depende de archivos. */
const FILE_DEPENDENT_STEPS: StepKey[] = ['photo', 'identity', 'work_permit'];

const START_IP_LIMITER = new SlidingWindowLimiter(30, 60 * 60 * 1000);
const VERIFY_IP_LIMITER = new SlidingWindowLimiter(60, 60 * 60 * 1000);

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(CleanerApplicationsEntity)
    private readonly applications: Repository<CleanerApplicationsEntity>,
    @InjectRepository(OnboardingFilesEntity)
    private readonly files: Repository<OnboardingFilesEntity>,
    private readonly otp: OtpService,
    private readonly tokens: ApplicantTokenService,
    private readonly storage: SecureFileStorageService,
    private readonly audit: OnboardingAuditService,
    private readonly notify: OnboardingNotifyService,
    @Inject(LEGAL_SIGNATURE_LOOKUP)
    private readonly legal: LegalSignatureLookup,
  ) { }

  // ---------------------------------------------------------------- helpers

  static decodeSensitive(enc: string | null | undefined): SensitiveData {
    if (!enc) return {};
    try {
      return JSON.parse(decryptField(enc)) ?? {};
    } catch {
      throw new Error('No se pudieron descifrar los datos sensibles de la solicitud');
    }
  }

  static encodeSensitive(data: SensitiveData): string | null {
    const clean = Object.fromEntries(Object.entries(data ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    return Object.keys(clean).length ? encryptField(JSON.stringify(clean)) : null;
  }

  /** Datos sensibles descifrados de una solicitud (para reveal, W-9 del módulo legal, etc.). */
  async getSensitive(applicationId: string, manager?: EntityManager): Promise<SensitiveData> {
    const repo = manager ? manager.getRepository(CleanerApplicationsEntity) : this.applications;
    const row = await repo
      .createQueryBuilder('a')
      .select(['a.id', 'a.sensitiveEnc'])
      .where('a.id = :id', { id: applicationId })
      .getOne();
    return OnboardingService.decodeSensitive(row?.sensitiveEnc);
  }

  /**
   * Datos del W-9 listos para llenar el PDF (lo usa el módulo legal):
   * datos del paso w9 + TIN efectivo en claro (el del paso w9 o el del paso ssn).
   */
  async getW9Data(applicationId: string) {
    const app = await this.applications.findOne({ where: { id: applicationId } });
    if (!app) throw new NotFoundException('Application not found');
    const sensitive = await this.getSensitive(applicationId);
    const steps = app.steps ?? {};
    const { tin, tinType } = effectiveW9Tin(steps, sensitive);
    return { ...(steps.w9?.data ?? {}), tin, tinType, complete: !!steps.w9?.complete };
  }

  private async liveFiles(applicationId: string): Promise<OnboardingFilesEntity[]> {
    return this.files.find({ where: { applicationId, deletedAt: IsNull() }, order: { createdAt: 'ASC' } });
  }

  private stepContext(app: CleanerApplicationsEntity, files: OnboardingFilesEntity[]): StepContext {
    return { phone: app.phone, fileKinds: files.map((f) => f.kind as FileKind) };
  }

  previewUrl(fileId: string): string {
    return `${this.storage.publicBaseUrl()}/onboarding/files/${fileId}?${this.storage.signedQuery(fileId)}`;
  }

  fileView(file: OnboardingFilesEntity): FileView {
    return { fileId: file.id, kind: file.kind, mime: file.mime, size: file.size, previewUrl: this.previewUrl(file.id), createdAt: file.createdAt };
  }

  private async legalState(applicationId: string) {
    const [consentSigned, w9Signed] = await Promise.all([this.legal.hasValidConsent(applicationId), this.legal.hasW9(applicationId)]);
    const consentInfo = consentSigned && this.legal.getConsentInfo ? await this.legal.getConsentInfo(applicationId) : null;
    const w9Info = w9Signed && this.legal.getW9Info ? await this.legal.getW9Info(applicationId) : null;
    return {
      consent: { signed: consentSigned, ...(consentInfo ?? {}) },
      w9: { signed: w9Signed, ...(w9Info ?? {}) },
    };
  }

  async buildView(app: CleanerApplicationsEntity, extraErrors?: { step: StepKey; errors: FieldErrors }): Promise<ApplicationView> {
    const [files, legal] = await Promise.all([this.liveFiles(app.id), this.legalState(app.id)]);
    const stored = app.steps ?? {};
    const steps = {} as Record<StepKey, StepView>;
    for (const key of STEP_KEYS) {
      const s = stored[key] ?? {};
      let complete = !!s.complete;
      let data: Record<string, any> = { ...(s.data ?? {}) };
      if (key === 'consent') complete = legal.consent.signed;
      if (key === 'review') complete = !EDITABLE_STATUSES.includes(app.status as ApplicationStatus);
      if (key === 'language') data = { language: app.language, ...data };
      if (key === 'account') data = { firstName: app.firstName, lastName: app.lastName, email: app.email, ...data, phone: app.phone };
      if (key === 'w9') {
        const ssnData = stored.ssn?.data ?? {};
        if (!data.tinLast4 && ssnData.ssnLast4) {
          data.tinLast4 = ssnData.ssnLast4;
          data.tinPrefilled = true;
          if (!data.tinType) data.tinType = ssnData.taxIdType === 'ein' ? 'ein' : 'ssn';
        }
        if (!data.taxClassification) data.taxClassification = 'individual';
      }
      const view: StepView = { complete, data };
      if (extraErrors?.step === key && Object.keys(extraErrors.errors).length) view.errors = extraErrors.errors;
      steps[key] = view;
    }
    const currentStep = (STEP_KEYS.find((k) => !steps[k].complete) ?? 'review') as StepKey;
    return {
      id: app.id,
      status: app.status,
      language: app.language,
      devicePlatform: app.devicePlatform ?? null,
      currentStep,
      steps,
      files: files.map((f) => this.fileView(f)),
      consent: legal.consent,
      w9: legal.w9,
      changeRequests: app.changeRequests ?? [],
      submittedAt: app.submittedAt,
      decidedAt: app.decidedAt,
      rejectionReason: app.rejectionReason,
    };
  }

  private async findOpenByPhone(phone: string): Promise<CleanerApplicationsEntity | null> {
    return this.applications.findOne({
      where: { phone, status: In(OPEN_STATUSES as string[]) },
      order: { id: 'DESC' },
    });
  }

  private assertEditable(app: CleanerApplicationsEntity) {
    if (!EDITABLE_STATUSES.includes(app.status as ApplicationStatus)) {
      throw new ConflictException({ statusCode: 409, code: 'APPLICATION_LOCKED', message: `Application is ${app.status} and cannot be edited` });
    }
  }

  private async assertConsent(app: CleanerApplicationsEntity) {
    if (!(await this.legal.hasValidConsent(app.id))) {
      throw new ConflictException({ statusCode: 409, code: 'CONSENT_REQUIRED', message: 'The consent agreement must be signed first' });
    }
  }

  // ------------------------------------------------------------ applicant auth

  async start(
    dto: { phone: string; email: string; firstName: string; lastName: string; language: string; devicePlatform?: 'ios' | 'android' },
    meta: RequestMeta,
  ) {
    if (meta.ip && !START_IP_LIMITER.hit(`start:${meta.ip}`)) throw new TooManyRequestsException('Too many requests. Try again later.');
    const phone = normalizeUsPhone(dto.phone);
    if (!phone) throw new BadRequestException({ statusCode: 400, code: 'INVALID_PHONE', message: 'A valid US phone number is required', errors: { phone: 'invalid' } });
    const existing = await this.findOpenByPhone(phone);
    const language = lang(existing?.language ?? dto.language);
    const payload = existing
      ? null
      : {
        firstName: sanitizeText(dto.firstName, 60),
        lastName: sanitizeText(dto.lastName, 60),
        email: String(dto.email ?? '').trim().toLowerCase(),
        language: lang(dto.language),
        devicePlatform: dto.devicePlatform ?? null,
        ip: meta.ip,
        userAgent: meta.userAgent,
      };
    const code = await this.otp.issue({ phone, purpose: existing ? 'resume' : 'start', payload, ip: meta.ip });
    this.notify.sendInBackground(phone, msgOtp(language, code), 'otp');
    return { otpSent: true, resumeHint: existing ? 'existing_application' : null };
  }

  async resume(dto: { phone: string }, meta: RequestMeta) {
    if (meta.ip && !START_IP_LIMITER.hit(`start:${meta.ip}`)) throw new TooManyRequestsException('Too many requests. Try again later.');
    const phone = normalizeUsPhone(dto.phone);
    if (!phone) throw new BadRequestException({ statusCode: 400, code: 'INVALID_PHONE', message: 'A valid US phone number is required', errors: { phone: 'invalid' } });
    const existing = await this.findOpenByPhone(phone);
    // Misma respuesta exista o no (no revela qué teléfonos tienen solicitud).
    if (existing) {
      const code = await this.otp.issue({ phone, purpose: 'resume', ip: meta.ip });
      this.notify.sendInBackground(phone, msgOtp(lang(existing.language), code), 'otp');
    }
    return { otpSent: true };
  }

  async verify(dto: { phone: string; code: string }, meta: RequestMeta) {
    if (meta.ip && !VERIFY_IP_LIMITER.hit(`verify:${meta.ip}`)) throw new TooManyRequestsException('Too many requests. Try again later.');
    const phone = normalizeUsPhone(dto.phone);
    if (!phone) throw new BadRequestException({ statusCode: 400, code: 'INVALID_CODE', message: 'Invalid or expired code' });
    const otp = await this.otp.verify(phone, dto.code);

    let app = await this.findOpenByPhone(phone);
    let created = false;
    if (!app) {
      const p = otp.payload;
      if (!p) throw new NotFoundException({ statusCode: 404, code: 'NO_APPLICATION', message: 'No open application for this phone. Start a new one.' });
      const now = new Date();
      app = await this.applications.save(
        this.applications.create({
          status: 'draft',
          language: lang(p.language),
          firstName: p.firstName ?? null,
          lastName: p.lastName ?? null,
          email: p.email ?? null,
          phone,
          devicePlatform: p.devicePlatform ?? null,
          steps: {
            language: { complete: true, data: { language: lang(p.language) }, updatedAt: now.toISOString(), completedAt: now.toISOString() },
            account: { complete: false, data: { firstName: p.firstName ?? null, lastName: p.lastName ?? null, email: p.email ?? null, phone }, updatedAt: now.toISOString() },
          },
          changeRequests: [],
          startIp: p.ip ?? meta.ip,
          startUserAgent: p.userAgent ?? meta.userAgent,
          lastActivityAt: now,
        }),
      );
      // El paso account queda completo si los datos de inicio son válidos.
      const errors = validateStepComplete('account', app.steps.account.data, {}, this.stepContext(app, []));
      if (!Object.keys(errors).length) {
        app.steps.account.complete = true;
        app.steps.account.completedAt = now.toISOString();
        await this.applications.update({ id: app.id }, { steps: app.steps });
      }
      created = true;
    }
    await this.audit.log({ applicationId: app.id, actorType: 'applicant', action: created ? 'application_created' : 'applicant_login', meta });
    return { token: this.tokens.sign(app.id), application: await this.buildView(app) };
  }

  // ------------------------------------------------------------ applicant API

  async getMe(app: CleanerApplicationsEntity) {
    return this.buildView(app);
  }

  async patchStep(app: CleanerApplicationsEntity, stepKey: string, body: { data?: Record<string, unknown>; complete?: boolean }, meta: RequestMeta) {
    if (!STEP_KEYS.includes(stepKey as StepKey)) throw new NotFoundException('Unknown step');
    const step = stepKey as StepKey;
    if (step === 'consent') throw new BadRequestException({ statusCode: 400, code: 'USE_CONSENT_ENDPOINT', message: 'Use POST /onboarding/me/consent' });
    if (!EDITABLE_STEPS.includes(step)) throw new BadRequestException({ statusCode: 400, code: 'STEP_NOT_EDITABLE', message: 'This step has no editable data' });
    this.assertEditable(app);
    if (STEPS_REQUIRING_CONSENT.includes(step)) await this.assertConsent(app);
    const data = body?.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};

    let resultErrors: FieldErrors = {};
    const saved = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(CleanerApplicationsEntity);
      const row = await repo
        .createQueryBuilder('a')
        .addSelect('a.sensitiveEnc')
        .setLock('pessimistic_write')
        .where('a.id = :id', { id: app.id })
        .getOne();
      if (!row) throw new NotFoundException('Application not found');
      this.assertEditable(row);
      const files = await manager.getRepository(OnboardingFilesEntity).find({ where: { applicationId: row.id, deletedAt: IsNull() } });
      const ctx = this.stepContext(row, files);
      const steps = { ...(row.steps ?? {}) };
      const current = steps[step] ?? { complete: false, data: {} };
      const sensitive = OnboardingService.decodeSensitive(row.sensitiveEnc);

      const patched = applyStepPatch(step, data, { data: current.data ?? {}, sensitive }, ctx);
      resultErrors = { ...patched.errors };

      const fullErrors = validateStepComplete(step, patched.data, patched.sensitive, ctx, steps);
      let complete = !!current.complete;
      if (body?.complete) {
        complete = Object.keys(fullErrors).length === 0 && Object.keys(patched.errors).length === 0;
        if (!complete) resultErrors = { ...fullErrors, ...patched.errors };
      } else if (complete && Object.keys(fullErrors).length) {
        complete = false;
      }

      const nowIso = new Date().toISOString();
      // W-9: si cambian sus datos (o el TIN) después de firmar, la firma deja de valer
      // (legal-lookup compara signed_at con dataChangedAt) y hay que volver a firmar.
      const w9Fingerprint = (d: unknown, sens: any) => JSON.stringify([d, sens?.w9Tin ?? null, sens?.w9TinType ?? null]);
      const dataChangedAt = step === 'w9'
        && w9Fingerprint(current.data ?? {}, sensitive) !== w9Fingerprint(patched.data, patched.sensitive)
        ? nowIso
        : (current as any).dataChangedAt;
      steps[step] = {
        complete,
        data: patched.data,
        updatedAt: nowIso,
        ...(dataChangedAt ? { dataChangedAt } : {}),
        ...(complete ? { completedAt: current.completedAt && current.complete ? current.completedAt : nowIso } : {}),
      };
      const update: Partial<CleanerApplicationsEntity> = {
        steps,
        sensitiveEnc: OnboardingService.encodeSensitive(patched.sensitive),
        lastActivityAt: new Date(),
      };
      if (step === 'language' && patched.data.language) update.language = patched.data.language;
      if (step === 'account') {
        update.firstName = patched.data.firstName ?? null;
        update.lastName = patched.data.lastName ?? null;
        update.email = patched.data.email ?? null;
      }
      await repo.update({ id: row.id }, update);
      return { ...row, ...update, sensitiveEnc: undefined } as CleanerApplicationsEntity;
    });

    if (body?.complete) {
      await this.audit.log({ applicationId: app.id, actorType: 'applicant', action: 'step_saved', detail: { step, complete: !!saved.steps?.[step]?.complete }, meta });
    }
    return this.buildView(saved, { step, errors: resultErrors });
  }

  /** Recalcula la completitud de los pasos que dependen de archivos. */
  private async refreshFileDependentSteps(applicationId: string) {
    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(CleanerApplicationsEntity);
      const row = await repo.createQueryBuilder('a').addSelect('a.sensitiveEnc').setLock('pessimistic_write').where('a.id = :id', { id: applicationId }).getOne();
      if (!row) return;
      const files = await manager.getRepository(OnboardingFilesEntity).find({ where: { applicationId, deletedAt: IsNull() } });
      const ctx = this.stepContext(row, files);
      const sensitive = OnboardingService.decodeSensitive(row.sensitiveEnc);
      const steps = { ...(row.steps ?? {}) };
      let changed = false;
      for (const key of FILE_DEPENDENT_STEPS) {
        const s = steps[key] ?? { complete: false, data: {} };
        const ok = Object.keys(validateStepComplete(key, s.data ?? {}, sensitive, ctx, steps)).length === 0;
        // La foto se completa sola al subirla; los demás solo pueden perder la marca.
        const complete = key === 'photo' ? ok : !!s.complete && ok;
        if (complete !== !!s.complete) {
          steps[key] = { ...s, complete, updatedAt: new Date().toISOString(), ...(complete ? { completedAt: new Date().toISOString() } : {}) };
          changed = true;
        }
      }
      if (changed) await repo.update({ id: applicationId }, { steps, lastActivityAt: new Date() });
    });
  }

  async uploadFile(app: CleanerApplicationsEntity, kind: string, file: Express.Multer.File | undefined, meta: RequestMeta) {
    if (!Object.keys(FILE_KIND_LIMITS).includes(kind)) throw new BadRequestException({ statusCode: 400, code: 'INVALID_KIND', message: 'Invalid file kind' });
    if (!file?.buffer?.length) throw new BadRequestException({ statusCode: 400, code: 'FILE_REQUIRED', message: 'File is required' });
    this.assertEditable(app);
    await this.assertConsent(app);
    const fileKind = kind as FileKind;

    const live = await this.liveFiles(app.id);
    const sameKind = live.filter((f) => f.kind === fileKind);
    const limit = FILE_KIND_LIMITS[fileKind];
    const replacing = limit === 1 && sameKind.length >= 1;
    if (!replacing && sameKind.length >= limit) {
      throw new BadRequestException({ statusCode: 400, code: 'FILE_LIMIT', message: `Maximum ${limit} file(s) of type ${fileKind}` });
    }
    if (!replacing && live.length >= envVars.ONBOARDING_MAX_FILES) {
      throw new BadRequestException({ statusCode: 400, code: 'FILE_LIMIT', message: 'Maximum number of files reached' });
    }

    let stored;
    try {
      stored = await this.storage.storeUpload(file.buffer, `onboarding/${app.id}`, { allowPdf: PDF_ALLOWED_KINDS.includes(fileKind) });
    } catch (error) {
      if (error instanceof UploadRejectedError) {
        throw new BadRequestException({ statusCode: 400, code: 'FILE_REJECTED', reason: error.reason, message: error.message });
      }
      throw error;
    }

    const entity = await this.files.save(
      this.files.create({
        id: stored.id,
        applicationId: app.id,
        kind: fileKind,
        mime: stored.mime,
        size: stored.size,
        sha256: stored.sha256,
        storagePath: stored.storagePath,
        deletedAt: null,
      }),
    );
    if (replacing) {
      for (const old of sameKind) await this.softDeleteFile(old);
    }
    await this.refreshFileDependentSteps(app.id);
    await this.audit.log({ applicationId: app.id, actorType: 'applicant', action: 'file_uploaded', detail: { fileId: entity.id, kind: fileKind, mime: entity.mime, size: entity.size }, meta });
    return { fileId: entity.id, kind: entity.kind, mime: entity.mime, size: entity.size, previewUrl: this.previewUrl(entity.id) };
  }

  private async softDeleteFile(file: OnboardingFilesEntity) {
    await this.files.update({ id: file.id }, { deletedAt: new Date() });
    await this.storage.remove(file.storagePath);
  }

  async deleteFile(app: CleanerApplicationsEntity, fileId: string, meta: RequestMeta) {
    this.assertEditable(app);
    const file = await this.files.findOne({ where: { id: fileId, applicationId: app.id, deletedAt: IsNull() } });
    if (!file) throw new NotFoundException('File not found');
    await this.softDeleteFile(file);
    await this.refreshFileDependentSteps(app.id);
    await this.audit.log({ applicationId: app.id, actorType: 'applicant', action: 'file_deleted', detail: { fileId, kind: file.kind }, meta });
    return { deleted: true };
  }

  /** GET /onboarding/files/:fileId?exp&sig (URL firmada, sin auth). */
  async serveSignedFile(fileId: string, exp: unknown, sig: unknown, res: Response) {
    if (!/^[0-9a-f-]{36}$/i.test(fileId) || !this.storage.verifySignature(fileId, exp, sig)) {
      throw new ForbiddenException('Invalid or expired link');
    }
    const file = await this.files.findOne({ where: { id: fileId, deletedAt: IsNull() } });
    if (!file) throw new NotFoundException('File not found');
    const plain = await this.storage.read(file.storagePath);
    this.storage.sendFile(res, plain, file.mime, `${file.kind}.${file.mime === 'application/pdf' ? 'pdf' : 'jpg'}`);
  }

  /** Pasos obligatorios incompletos (revalidando todo, p. ej. un ID que venció). */
  async missingForSubmit(app: CleanerApplicationsEntity): Promise<Record<string, FieldErrors | string>> {
    const files = await this.liveFiles(app.id);
    const ctx = this.stepContext(app, files);
    const sensitive = await this.getSensitive(app.id);
    const steps = app.steps ?? {};
    const missing: Record<string, FieldErrors | string> = {};
    for (const key of REQUIRED_DATA_STEPS) {
      const s = steps[key] ?? { complete: false, data: {} };
      const data = key === 'language' ? { language: app.language, ...(s.data ?? {}) } : s.data ?? {};
      const errors = validateStepComplete(key, data, sensitive, ctx, steps);
      if (!s.complete && key !== 'language') missing[key] = Object.keys(errors).length ? errors : 'incomplete';
      else if (Object.keys(errors).length) missing[key] = errors;
    }
    if (!(await this.legal.hasValidConsent(app.id))) missing.consent = 'not_signed';
    if (!(await this.legal.hasW9(app.id))) missing.w9 = typeof missing.w9 === 'object' ? { ...(missing.w9 as FieldErrors), signature: 'required' } : 'not_signed';
    return missing;
  }

  async submit(app: CleanerApplicationsEntity, meta: RequestMeta) {
    const fresh = await this.applications.findOne({ where: { id: app.id } });
    let to: ApplicationStatus;
    try {
      to = nextStatus(fresh.status as ApplicationStatus, 'submit');
    } catch {
      throw new ConflictException({ statusCode: 409, code: 'INVALID_STATUS', message: `Cannot submit an application in status ${fresh.status}` });
    }
    const missing = await this.missingForSubmit(fresh);
    if (Object.keys(missing).length) {
      throw new BadRequestException({ statusCode: 400, code: 'INCOMPLETE', message: 'Some required steps are incomplete', missing });
    }
    const resubmitted = fresh.status === 'needs_changes';
    const now = new Date();
    await this.applications.update(
      { id: fresh.id },
      { status: to, submittedAt: now, submitIp: meta.ip, submitUserAgent: meta.userAgent, lastActivityAt: now },
    );
    await this.audit.log({ applicationId: fresh.id, actorType: 'applicant', action: resubmitted ? 'resubmitted' : 'submitted', meta });
    const updated = await this.applications.findOne({ where: { id: fresh.id } });
    this.notify.sendInBackground(updated.phone, msgSubmitted(lang(updated.language), this.notify.statusLink()), 'submitted');
    const fullName = [updated.firstName, updated.lastName].filter(Boolean).join(' ') || 'sin nombre';
    void this.notify.notifySuperAdmins(msgAdminNewApplication(updated.id, fullName, resubmitted));
    return this.buildView(updated);
  }

  async withdraw(app: CleanerApplicationsEntity, meta: RequestMeta) {
    const fresh = await this.applications.findOne({ where: { id: app.id } });
    let to: ApplicationStatus;
    try {
      to = nextStatus(fresh.status as ApplicationStatus, 'withdraw');
    } catch {
      throw new ConflictException({ statusCode: 409, code: 'INVALID_STATUS', message: `Cannot withdraw an application in status ${fresh.status}` });
    }
    const now = new Date();
    await this.applications.update({ id: fresh.id }, { status: to, withdrawnAt: now, lastActivityAt: now });
    await this.audit.log({ applicationId: fresh.id, actorType: 'applicant', action: 'withdrawn', meta });
    this.notify.sendInBackground(fresh.phone, msgWithdrawn(lang(fresh.language)), 'withdrawn');
    return this.buildView({ ...fresh, status: to, withdrawnAt: now });
  }
}
