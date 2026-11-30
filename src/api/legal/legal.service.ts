import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';

import { isOnboardingCryptoReady } from '../../common/crypto/field-crypto';
import { LegalDocumentsEntity } from '../../entities/legal_documents.entity';
import { LegalSignaturesEntity } from '../../entities/legal_signatures.entity';
import { UsersEntity } from '../../entities/users.entity';
import { isAdminLike } from '../../constants/roles';
import {
  APPLICATION_DATA_PROVIDER,
  ApplicationDataProvider,
  CONSENT_CODE,
  LegalDocumentSummary,
  normalizeLanguage,
  PendingLegalProvider,
  W9_CODE,
  W9_VERSION,
} from './legal.constants';
import { extractTitle, sanitizeLegalHtml, sha256Hex } from './legal-html.util';
import {
  computePendingLegal,
  selectActiveDocument,
  toLegalSummary,
} from './legal-logic.util';
import { generateConsentPdf } from './legal-pdf.util';
import {
  buildLegalFileUrl,
  readEncryptedLegalBlob,
  writeEncryptedLegalBlob,
} from './legal-storage.util';
import {
  sanitizePlainText,
  SignatureInput,
  validateConsents,
  validateFullName,
  validateSignatureInput,
  ValidatedSignature,
} from './signature-input.util';
import { fillW9Pdf, validateW9Data, w9TemplateSha256 } from './w9-pdf.util';
import {
  ActivateLegalDocumentDto,
  CreateLegalDocumentDto,
} from './dto/legal.dto';

export interface SignBody {
  consents: unknown;
  signature: SignatureInput;
  fullName: string;
}

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

export interface SignatureView {
  id: string;
  code: string;
  version: string;
  language: string;
  title: string | null;
  fullName: string;
  method: string;
  signedAt: Date;
  applicationId: string | null;
  userId: string | null;
  documentSha256: string;
  pdfSha256: string | null;
  pdfUrl: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

/** Idioma en el que se firman los documentos legales. */
export const SIGNING_LANGUAGE = 'en';

@Injectable()
export class LegalService implements PendingLegalProvider {
  private readonly logger = new Logger(LegalService.name);

  constructor(
    @InjectRepository(LegalDocumentsEntity)
    private readonly documentsRepo: Repository<LegalDocumentsEntity>,
    @InjectRepository(LegalSignaturesEntity)
    private readonly signaturesRepo: Repository<LegalSignaturesEntity>,
    @InjectRepository(UsersEntity)
    private readonly usersRepo: Repository<UsersEntity>,
    @Inject(APPLICATION_DATA_PROVIDER)
    private readonly applicationData: ApplicationDataProvider,
  ) {}

  // ---------------------------------------------------------------- Documentos

  async getActiveDocument(
    code: string,
    lang: string,
  ): Promise<LegalDocumentsEntity> {
    const language = normalizeLanguage(lang);
    const docs = await this.documentsRepo.find({
      where: { code, language, isActive: true },
    });
    const doc = selectActiveDocument(docs, code, language);
    if (!doc)
      throw new NotFoundException(
        'No active legal document for that code and language.',
      );
    return doc;
  }

  async getActiveDocumentView(code: string, lang: string) {
    const doc = await this.getActiveDocument(code, lang);
    const languages = (
      await this.documentsRepo.find({
        where: { code, isActive: true },
        select: ['language'],
      })
    )
      .map((d) => d.language)
      .sort();
    return {
      id: String(doc.id),
      code: doc.code,
      version: doc.version,
      language: doc.language,
      title: doc.title,
      html: doc.html,
      effectiveDate: doc.effectiveDate,
      issuedDate: doc.issuedDate,
      sha256: doc.sha256,
      requiresReacceptance: doc.requiresReacceptance,
      availableLanguages: [...new Set(languages)],
    };
  }

  listDocuments(filter: { code?: string; language?: string } = {}) {
    const where: Record<string, unknown> = {};
    if (filter.code) where.code = filter.code;
    if (filter.language) where.language = filter.language;
    return this.documentsRepo.find({
      where,
      order: { code: 'ASC', language: 'ASC', createdAt: 'DESC' },
    });
  }

  async createDocument(
    dto: CreateLegalDocumentDto,
    user: Pick<UsersEntity, 'id' | 'roleId'>,
  ) {
    assertAdmin(user);
    const html = sanitizeLegalHtml(dto.html);
    if (!html)
      throw new BadRequestException(
        'HTML content is empty after sanitization.',
      );
    const exists = await this.documentsRepo.findOne({
      where: { code: dto.code, version: dto.version, language: dto.language },
    });
    if (exists)
      throw new ConflictException('That code/version/language already exists.');
    const title =
      sanitizePlainText(dto.title, 255) || extractTitle(html) || dto.code;
    const doc = this.documentsRepo.create({
      code: dto.code,
      version: dto.version,
      language: dto.language,
      title,
      html,
      sha256: sha256Hex(html),
      effectiveDate: dto.effectiveDate,
      issuedDate: dto.issuedDate ?? null,
      isActive: false,
      requiresReacceptance: !!dto.requiresReacceptance,
      createdByUserId: user?.id ? String(user.id) : null,
    });
    return this.documentsRepo.save(doc);
  }

  /**
   * Activa una versión: desactiva las demás del mismo code+language y recalcula
   * el sha256 del HTML. Si ya estaba activa solo cambia requiresReacceptance.
   */
  async activateDocument(
    id: string,
    dto: ActivateLegalDocumentDto,
    user: Pick<UsersEntity, 'id' | 'roleId'>,
  ) {
    assertAdmin(user);
    return this.documentsRepo.manager.transaction(async (em) => {
      const repo = em.getRepository(LegalDocumentsEntity);
      const doc = await repo.findOne({ where: { id } });
      if (!doc) throw new NotFoundException('Legal document not found.');
      await repo.update(
        {
          code: doc.code,
          language: doc.language,
          isActive: true,
          id: Not(doc.id),
        },
        { isActive: false },
      );
      doc.isActive = true;
      doc.sha256 = sha256Hex(doc.html);
      if (typeof dto?.requiresReacceptance === 'boolean')
        doc.requiresReacceptance = dto.requiresReacceptance;
      const saved = await repo.save(doc);
      this.logger.log(
        `Documento legal activado: ${doc.code} v${doc.version} ${doc.language} (id ${doc.id})`,
      );
      return saved;
    });
  }

  // ---------------------------------------------------------------- Firma de documentos legales

  private assertCryptoReady() {
    if (!isOnboardingCryptoReady()) {
      throw new ServiceUnavailableException(
        'Onboarding storage is not configured.',
      );
    }
  }

  /** Documento a firmar: debe existir y ser la versión ACTIVA (se rechaza una versión vieja). */
  async getSignableDocument(
    documentId: string,
    expectedCode?: string,
  ): Promise<LegalDocumentsEntity> {
    if (!/^\d+$/.test(String(documentId ?? '')))
      throw new BadRequestException('Invalid legal document id.');
    const doc = await this.documentsRepo.findOne({
      where: { id: String(documentId) },
    });
    if (!doc) throw new NotFoundException('Legal document not found.');
    if (expectedCode && doc.code !== expectedCode) {
      throw new BadRequestException({
        code: 'WRONG_DOCUMENT',
        message: `Expected document ${expectedCode}.`,
      });
    }
    // Se puede LEER en inglés o español, pero se FIRMA siempre la versión en inglés
    // (la oficial; prevalece según la cláusula 16).
    if (doc.language !== SIGNING_LANGUAGE) {
      throw new BadRequestException({
        code: 'SIGN_IN_ENGLISH',
        message: 'The document must be signed in its English version.',
      });
    }
    if (!doc.isActive) {
      throw new ConflictException({
        code: 'STALE_DOCUMENT_VERSION',
        message:
          'This document version is no longer active. Reload and sign the current version.',
      });
    }
    return doc;
  }

  private async createSignature(params: {
    doc: LegalDocumentsEntity;
    body: SignBody;
    meta: RequestMeta;
    applicationId?: string | null;
    userId?: string | null;
    email?: string | null;
  }): Promise<LegalSignaturesEntity> {
    const { doc, body, meta } = params;
    const consents = {
      ...(validateConsents(body?.consents) as Record<string, unknown>),
      readingLanguage: (body as any)?.readingLanguage === 'es' ? 'es' : 'en',
    };
    const fullName = validateFullName(body?.fullName);
    const signature: ValidatedSignature = await validateSignatureInput(
      body?.signature,
    );
    this.assertCryptoReady();

    const signedAt = new Date();
    const signatureImagePath = signature.png
      ? await writeEncryptedLegalBlob(signature.png)
      : null;

    let row = this.signaturesRepo.create({
      legalDocumentId: String(doc.id),
      code: doc.code,
      version: doc.version,
      language: doc.language,
      // Hash del HTML exacto servido (el que se guarda y se devuelve en /active).
      documentSha256: sha256Hex(doc.html),
      applicationId: params.applicationId ?? null,
      userId: params.userId ?? null,
      fullName,
      consents,
      method: signature.method,
      signatureImagePath,
      typedName: signature.typedName ?? null,
      signedAt,
      ip: meta.ip,
      userAgent: meta.userAgent,
      pdfPath: null,
      pdfSha256: null,
    });
    row = await this.signaturesRepo.save(row);

    try {
      await this.attachConsentPdf(row, doc, signature, params.email ?? null);
    } catch (e) {
      // Sin PDF la firma no es válida: se descarta el registro incompleto.
      await this.signaturesRepo.delete(row.id);
      throw e;
    }
    this.logger.log(
      `Firma legal registrada: ${doc.code} v${doc.version} ${doc.language} (firma ${row.id})`,
    );
    return row;
  }

  private async attachConsentPdf(
    row: LegalSignaturesEntity,
    doc: LegalDocumentsEntity,
    signature: ValidatedSignature,
    email: string | null,
  ) {
    const pdf = await generateConsentPdf({
      document: {
        code: doc.code,
        version: doc.version,
        language: doc.language,
        title: doc.title,
        html: doc.html,
        sha256: row.documentSha256,
        issuedDate: doc.issuedDate,
        effectiveDate: doc.effectiveDate,
      },
      signature: {
        id: String(row.id),
        fullName: row.fullName,
        method: signature.method,
        png: signature.png,
        typedName: signature.typedName,
        signedAt: row.signedAt,
        ip: row.ip,
        userAgent: row.userAgent,
        applicationId: row.applicationId,
        userId: row.userId,
        email,
        readingLanguage: (row.consents as any)?.readingLanguage ?? null,
      },
    });
    row.pdfPath = await writeEncryptedLegalBlob(pdf);
    row.pdfSha256 = sha256Hex(pdf);
    await this.signaturesRepo.save(row);
  }

  /** POST /onboarding/me/consent */
  async signConsentForApplicant(
    applicationId: string,
    legalDocumentId: string,
    body: SignBody,
    meta: RequestMeta,
  ) {
    const doc = await this.getSignableDocument(legalDocumentId, CONSENT_CODE);
    const existing = await this.signaturesRepo.findOne({
      where: { applicationId, code: doc.code, version: doc.version },
      order: { signedAt: 'DESC' },
    });
    if (existing)
      return {
        signatureId: String(existing.id),
        signedAt: existing.signedAt,
        pdfUrl: buildLegalFileUrl(String(existing.id)),
      };

    const identity = await this.applicationData
      .getApplicantIdentity(applicationId)
      .catch(() => null);
    const row = await this.createSignature({
      doc,
      body,
      meta,
      applicationId,
      email: identity?.email ?? null,
    });
    return {
      signatureId: String(row.id),
      signedAt: row.signedAt,
      pdfUrl: buildLegalFileUrl(String(row.id)),
    };
  }

  /** POST /me/legal/:documentId/sign (usuarios existentes). */
  async signForUser(
    user: Pick<UsersEntity, 'id' | 'email'>,
    documentId: string,
    body: SignBody,
    meta: RequestMeta,
  ) {
    const doc = await this.getSignableDocument(documentId);
    const existing = await this.signaturesRepo.findOne({
      where: { userId: String(user.id), code: doc.code, version: doc.version },
      order: { signedAt: 'DESC' },
    });
    if (existing)
      return {
        signatureId: String(existing.id),
        signedAt: existing.signedAt,
        pdfUrl: buildLegalFileUrl(String(existing.id)),
      };

    const row = await this.createSignature({
      doc,
      body,
      meta,
      userId: String(user.id),
      email: user.email ?? null,
    });
    return {
      signatureId: String(row.id),
      signedAt: row.signedAt,
      pdfUrl: buildLegalFileUrl(String(row.id)),
    };
  }

  // ---------------------------------------------------------------- W-9

  /** POST /onboarding/me/w9/sign: llena el W-9 oficial con los datos del paso w9 + TIN y lo firma. */
  async signW9ForApplicant(
    applicationId: string,
    signatureInput: SignatureInput,
    meta: RequestMeta,
  ) {
    const consent = await this.hasSigned(applicationId, CONSENT_CODE);
    if (!consent)
      throw new ConflictException({
        code: 'CONSENT_REQUIRED',
        message: 'Sign the consent agreement first.',
      });

    const signature = await validateSignatureInput(signatureInput);
    this.assertCryptoReady();

    const data = await this.applicationData.getW9Data(applicationId);
    if (!data)
      throw new ConflictException({
        code: 'W9_DATA_MISSING',
        message: 'Complete the W-9 step before signing.',
      });
    const missing = validateW9Data(data);
    if (missing.length)
      throw new BadRequestException({
        code: 'W9_DATA_INCOMPLETE',
        message: 'W-9 data is incomplete.',
        fields: missing,
      });

    const signedAt = new Date();
    const signatureImagePath = signature.png
      ? await writeEncryptedLegalBlob(signature.png)
      : null;
    let row = await this.signaturesRepo.save(
      this.signaturesRepo.create({
        legalDocumentId: null,
        code: W9_CODE,
        version: W9_VERSION,
        language: 'en',
        documentSha256: w9TemplateSha256(),
        applicationId,
        userId: null,
        fullName: sanitizePlainText(data.name, 150),
        consents: { certify: true },
        method: signature.method,
        signatureImagePath,
        typedName: signature.typedName ?? null,
        signedAt,
        ip: meta.ip,
        userAgent: meta.userAgent,
        pdfPath: null,
        pdfSha256: null,
      }),
    );

    try {
      const pdf = await fillW9Pdf(data, {
        method: signature.method,
        png: signature.png,
        typedName: signature.typedName ?? data.name,
        signedAt,
        signatureId: String(row.id),
      });
      row.pdfPath = await writeEncryptedLegalBlob(pdf);
      row.pdfSha256 = sha256Hex(pdf);
      row = await this.signaturesRepo.save(row);
    } catch (e) {
      await this.signaturesRepo.delete(row.id);
      throw e;
    }
    this.logger.log(`W-9 firmado (firma ${row.id})`);
    return {
      w9DocumentId: String(row.id),
      signedAt: row.signedAt,
      pdfUrl: buildLegalFileUrl(String(row.id)),
    };
  }

  // ---------------------------------------------------------------- Consultas

  /** true si la solicitud tiene una firma del código dado (para desbloquear pasos). */
  async hasSigned(applicationId: string, code: string): Promise<boolean> {
    const n = await this.signaturesRepo.count({
      where: { applicationId: String(applicationId), code },
    });
    return n > 0;
  }

  async getLatestSignature(
    applicationId: string,
    code: string,
  ): Promise<LegalSignaturesEntity | null> {
    return this.signaturesRepo.findOne({
      where: { applicationId: String(applicationId), code },
      order: { signedAt: 'DESC' },
    });
  }

  private async toViews(
    rows: LegalSignaturesEntity[],
    includeAudit = false,
  ): Promise<SignatureView[]> {
    const docIds = [
      ...new Set(rows.map((r) => r.legalDocumentId).filter(Boolean)),
    ] as string[];
    const docs = docIds.length
      ? await this.documentsRepo.find({
          where: { id: In(docIds) },
          select: ['id', 'title'],
        })
      : [];
    const titles = new Map(docs.map((d) => [String(d.id), d.title]));
    return rows.map((r) => ({
      id: String(r.id),
      code: r.code,
      version: r.version,
      language: r.language,
      title:
        r.code === W9_CODE
          ? 'Form W-9 (Rev. March 2024)'
          : (titles.get(String(r.legalDocumentId)) ?? null),
      fullName: r.fullName,
      method: r.method,
      signedAt: r.signedAt,
      applicationId: r.applicationId,
      userId: r.userId,
      documentSha256: r.documentSha256,
      pdfSha256: r.pdfSha256,
      pdfUrl: r.pdfPath ? buildLegalFileUrl(String(r.id)) : null,
      ...(includeAudit ? { ip: r.ip, userAgent: r.userAgent } : {}),
    }));
  }

  async listForApplication(applicationId: string) {
    const rows = await this.signaturesRepo.find({
      where: { applicationId: String(applicationId) },
      order: { signedAt: 'DESC' },
    });
    return this.toViews(rows);
  }

  async listForUser(userId: string) {
    const rows = await this.signaturesRepo.find({
      where: { userId: String(userId) },
      order: { signedAt: 'DESC' },
    });
    return this.toViews(rows);
  }

  async listSignaturesAdmin(
    filter: { userId?: string; applicationId?: string; code?: string },
    user: Pick<UsersEntity, 'roleId'>,
  ) {
    assertAdmin(user);
    const where: Record<string, unknown> = {};
    if (filter.userId) where.userId = filter.userId;
    if (filter.applicationId) where.applicationId = filter.applicationId;
    if (filter.code) where.code = filter.code;
    const rows = await this.signaturesRepo.find({
      where,
      order: { signedAt: 'DESC' },
      take: 500,
    });
    return this.toViews(rows, true);
  }

  /** PDF descifrado de una firma (para descargas). */
  async getSignaturePdf(
    signatureId: string,
  ): Promise<{
    buffer: Buffer;
    filename: string;
    signature: LegalSignaturesEntity;
  }> {
    if (!/^\d+$/.test(String(signatureId ?? ''))) throw new NotFoundException();
    const sig = await this.signaturesRepo.findOne({
      where: { id: String(signatureId) },
    });
    if (!sig?.pdfPath) throw new NotFoundException('Document not found.');
    this.assertCryptoReady();
    const buffer = await readEncryptedLegalBlob(sig.pdfPath);
    const date = new Date(sig.signedAt).toISOString().slice(0, 10);
    const base =
      sig.code === W9_CODE
        ? 'W9'
        : `${sig.code}-v${sig.version}-${sig.language.toUpperCase()}`;
    return {
      buffer,
      filename: `${base}-signed-${date}-${sig.id}.pdf`.replace(
        /[^A-Za-z0-9._-]/g,
        '_',
      ),
      signature: sig,
    };
  }

  // ---------------------------------------------------------------- Pendientes (PENDING_LEGAL_PROVIDER)

  async getPendingForUser(
    userId: string,
    preferredLanguage?: string | null,
  ): Promise<LegalDocumentSummary[]> {
    const active = await this.documentsRepo.find({
      where: { isActive: true, requiresReacceptance: true },
    });
    if (!active.length) return [];
    const signatures = await this.signaturesRepo.find({
      where: {
        userId: String(userId),
        code: In([...new Set(active.map((d) => d.code))]),
      },
      select: ['code', 'version', 'language', 'signedAt'],
      order: { signedAt: 'DESC' },
    });
    const lang = preferredLanguage || signatures[0]?.language || 'en';
    return computePendingLegal(active, signatures, lang);
  }

  // ---------------------------------------------------------------- Aprobación

  /**
   * Al aprobar la solicitud: copia (enlaza) sus firmas al usuario creado.
   * Idempotente; no toca firmas ya enlazadas a otro usuario.
   */
  async linkApplicationToUser(
    applicationId: string,
    userId: string,
  ): Promise<number> {
    const result = await this.signaturesRepo.update(
      { applicationId: String(applicationId), userId: IsNull() },
      { userId: String(userId) },
    );
    return result.affected ?? 0;
  }

  // ---------------------------------------------------------------- Seed

  /** Inserta (si falta) un documento y lo activa si no hay otra versión activa para su code+language. */
  async seedDocument(input: {
    code: string;
    version: string;
    language: string;
    title: string;
    html: string;
    effectiveDate: string;
    issuedDate: string | null;
    requiresReacceptance: boolean;
  }): Promise<'created' | 'exists'> {
    const exists = await this.documentsRepo.findOne({
      where: {
        code: input.code,
        version: input.version,
        language: input.language,
      },
    });
    if (exists) {
      // Corrección de texto de la misma versión (p. ej. quitar los renglones en
      // blanco de firma): solo si nadie la ha firmado todavía.
      const sha = sha256Hex(input.html);
      if (exists.sha256 !== sha) {
        // La copia de LECTURA (no inglés) se puede corregir aunque tenga firmas viejas:
        // cada firma guarda su propio PDF y el hash del texto que se firmó.
        const signed = input.language === SIGNING_LANGUAGE
          ? await this.signaturesRepo.count({ where: { legalDocumentId: exists.id } as any })
          : 0;
        if (signed === 0) {
          await this.documentsRepo.update(exists.id, { html: input.html, title: input.title, sha256: sha });
          return 'exists';
        }
        this.logger.warn(`${input.code} v${input.version} ${input.language} ya tiene firmas: no se modifica su texto (crear una versión nueva).`);
      }
      return 'exists';
    }
    const anyActive = await this.documentsRepo.count({
      where: { code: input.code, language: input.language, isActive: true },
    });
    await this.documentsRepo.save(
      this.documentsRepo.create({
        ...input,
        sha256: sha256Hex(input.html),
        isActive: anyActive === 0,
        createdByUserId: null,
      }),
    );
    return 'created';
  }
}

export const assertAdmin = (
  user: Pick<UsersEntity, 'roleId'> | null | undefined,
) => {
  // Rol 1 y rol 9 (Admin Papel): las mutaciones del rol 9 ya fueron retenidas por el
  // interceptor de aprobaciones; solo llegan aquí al re-ejecutarse aprobadas.
  if (!user || !isAdminLike(user.roleId))
    throw new ForbiddenException(
      'Only administrators can manage legal documents.',
    );
};

export { toLegalSummary };
