import { jsonTransformer } from "./json.transformer";
import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Registro de firma electrónica. Histórico: nunca se borra (salvo purga legal).
 *
 * - code 'QPS-LEGAL-001' (consentimiento) o cualquier documento legal: legal_document_id
 *   apunta a legal_documents; document_sha256 = hash del HTML exacto mostrado.
 * - code 'W9': W-9 oficial del IRS llenado y firmado; legal_document_id = null,
 *   version = 'Rev. March 2024', document_sha256 = hash de la plantilla fw9.pdf.
 *
 * El core de onboarding consulta por (application_id, code) para desbloquear pasos.
 * Las rutas de archivo apuntan a blobs CIFRADOS en secure-storage/legal/.
 */
@Index("legal_signatures_application_code", ["applicationId", "code"], {})
@Index("legal_signatures_user_code", ["userId", "code"], {})
@Index("legal_signatures_document", ["legalDocumentId"], {})
@Entity("legal_signatures", { schema: "services_dbqa" })
export class LegalSignaturesEntity {
  @PrimaryGeneratedColumn({ type: "bigint", name: "id", unsigned: true })
  id: string;

  @Column("bigint", { name: "legal_document_id", unsigned: true, nullable: true })
  legalDocumentId: string | null;

  @Column("varchar", { name: "code", length: 40 })
  code: string;

  @Column("varchar", { name: "version", length: 20 })
  version: string;

  @Column("varchar", { name: "language", length: 5 })
  language: string;

  @Column("char", { name: "document_sha256", length: 64 })
  documentSha256: string;

  @Column("bigint", { name: "application_id", unsigned: true, nullable: true })
  applicationId: string | null;

  @Column("bigint", { name: "user_id", unsigned: true, nullable: true })
  userId: string | null;

  @Column("varchar", { name: "full_name", length: 150 })
  fullName: string;

  /** { read, authorize, esign } (consentimiento) o { certify } (W-9). */
  // longtext y no json: ver pending_changes.body (se borraba en cada arranque).
  @Column("longtext", { name: "consents", nullable: true, transformer: jsonTransformer })
  consents: Record<string, boolean | string> | null;

  /** 'drawn' | 'typed' */
  @Column("varchar", { name: "method", length: 10 })
  method: string;

  /** Ruta relativa (secure-storage/legal/...) del PNG de la firma, cifrado. Solo método 'drawn'. */
  @Column("varchar", { name: "signature_image_path", length: 255, nullable: true })
  signatureImagePath: string | null;

  @Column("varchar", { name: "typed_name", length: 150, nullable: true })
  typedName: string | null;

  @Column("datetime", { name: "signed_at", precision: 3 })
  signedAt: Date;

  @Column("varchar", { name: "ip", length: 64, nullable: true })
  ip: string | null;

  @Column("varchar", { name: "user_agent", length: 500, nullable: true })
  userAgent: string | null;

  /** Ruta relativa del PDF generado (cifrado). */
  @Column("varchar", { name: "pdf_path", length: 255, nullable: true })
  pdfPath: string | null;

  /** SHA-256 del PDF en claro. */
  @Column("char", { name: "pdf_sha256", length: 64, nullable: true })
  pdfSha256: string | null;

  @Column("timestamp", { name: "created_at", default: () => "CURRENT_TIMESTAMP" })
  createdAt: Date;
}
