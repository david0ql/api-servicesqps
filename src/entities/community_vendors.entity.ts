import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Vendedores de un complex y su porcentaje. Puede haber varios a la vez (Felix:
 * 20% si lo consigue uno solo, 10% y 10% si van en conjunto). Cada fila es un
 * tramo con fechas: cambiar el % cierra el tramo y abre otro, para que los
 * reportes de semanas pasadas no cambien.
 */
@Index("community_vendors_community", ["communityId"], {})
@Index("community_vendors_vendor", ["vendorUserId"], {})
@Entity("community_vendors", { schema: "services_dbqa" })
export class CommunityVendorsEntity {
  @PrimaryGeneratedColumn({ type: "bigint", name: "id", unsigned: true })
  id: string;

  @Column("bigint", { name: "community_id", unsigned: true })
  communityId: string;

  @Column("bigint", { name: "vendor_user_id", unsigned: true })
  vendorUserId: string;

  /** 0.2000 = 20% de lo facturado (servicios + extras). */
  @Column("decimal", { name: "rate", precision: 5, scale: 4 })
  rate: string;

  /** Primer día que cuenta (YYYY-MM-DD). */
  @Column("date", { name: "from_date" })
  fromDate: string;

  /** Último día que cuenta; null = sigue vigente. */
  @Column("date", { name: "to_date", nullable: true })
  toDate: string | null;

  @Column("timestamp", { name: "created_at", default: () => "CURRENT_TIMESTAMP" })
  createdAt: Date;
}
