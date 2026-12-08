import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Códigos de descarga de la app para iPhone (Apple Volume Purchase / Apple
 * Business: "Code Redemption Link"). Cada código sirve UNA sola vez, así que
 * se asigna uno distinto a cada cleaner aprobada y se le manda en el SMS con
 * sus credenciales. Se cargan desde el Excel que entrega Apple.
 */
@Index("app_download_codes_code", ["code"], { unique: true })
@Index("app_download_codes_assigned", ["assignedAt"], {})
@Entity("app_download_codes", { schema: "services_dbqa" })
export class AppDownloadCodesEntity {
  @PrimaryGeneratedColumn({ type: "bigint", name: "id", unsigned: true })
  id: string;

  @Column("varchar", { name: "code", length: 40 })
  code: string;

  @Column("varchar", { name: "url", length: 255 })
  url: string;

  @Column("varchar", { name: "platform", length: 10, default: () => "'ios'" })
  platform: string;

  /** Lote / orden de Apple (ej. "MLJWZ5H0KK #51"). */
  @Column("varchar", { name: "batch", length: 60, nullable: true })
  batch: string | null;

  @Column("bigint", { name: "assigned_application_id", unsigned: true, nullable: true })
  assignedApplicationId: string | null;

  @Column("bigint", { name: "assigned_user_id", unsigned: true, nullable: true })
  assignedUserId: string | null;

  @Column("timestamp", { name: "assigned_at", nullable: true })
  assignedAt: Date | null;

  @Column("timestamp", { name: "created_at", default: () => "CURRENT_TIMESTAMP" })
  createdAt: Date;
}
