import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Documento legal versionado (p. ej. QPS-LEGAL-001 v1.0 en EN y ES).
 * Una sola versión activa por (code, language). `html` es el fragmento exacto
 * que se muestra al firmante; `sha256` es su hash (se guarda en cada firma).
 */
@Index("legal_documents_code_version_lang", ["code", "version", "language"], { unique: true })
@Index("legal_documents_code_lang_active", ["code", "language", "isActive"], {})
@Entity("legal_documents", { schema: "services_dbqa" })
export class LegalDocumentsEntity {
  @PrimaryGeneratedColumn({ type: "bigint", name: "id", unsigned: true })
  id: string;

  @Column("varchar", { name: "code", length: 40 })
  code: string;

  @Column("varchar", { name: "version", length: 20 })
  version: string;

  /** 'en' | 'es' */
  @Column("varchar", { name: "language", length: 5 })
  language: string;

  @Column("varchar", { name: "title", length: 255 })
  title: string;

  @Column("longtext", { name: "html" })
  html: string;

  @Column("char", { name: "sha256", length: 64 })
  sha256: string;

  @Column("date", { name: "effective_date" })
  effectiveDate: string;

  @Column("date", { name: "issued_date", nullable: true })
  issuedDate: string | null;

  @Column("boolean", { name: "is_active", default: false })
  isActive: boolean;

  /** true = los usuarios existentes deben volver a firmar esta versión (gate en la app). */
  @Column("boolean", { name: "requires_reacceptance", default: false })
  requiresReacceptance: boolean;

  @Column("bigint", { name: "created_by_user_id", unsigned: true, nullable: true })
  createdByUserId: string | null;

  @Column("timestamp", { name: "created_at", default: () => "CURRENT_TIMESTAMP" })
  createdAt: Date;
}
