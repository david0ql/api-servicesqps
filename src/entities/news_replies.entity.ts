import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Respuestas a una noticia de Last News. Cada usuario tiene su conversación
 * privada con la oficina por noticia: `userId` es el dueño de la conversación
 * y `senderId` quien escribió (él mismo o un admin).
 */
@Index("news_replies_thread", ["newsId", "userId"], {})
@Entity("news_replies", { schema: "services_dbqa" })
export class NewsRepliesEntity {
  @PrimaryGeneratedColumn({ type: "bigint", name: "id", unsigned: true })
  id: string;

  @Column("bigint", { name: "news_id", unsigned: true })
  newsId: string;

  @Column("bigint", { name: "user_id", unsigned: true })
  userId: string;

  @Column("bigint", { name: "sender_id", unsigned: true })
  senderId: string;

  @Column("varchar", { name: "message", length: 1000 })
  message: string;

  /** Cuándo la vio la oficina (solo importa en las del usuario). */
  @Column("datetime", { name: "read_by_office_at", nullable: true })
  readByOfficeAt: Date | null;

  @Column("timestamp", { name: "created_at", default: () => "CURRENT_TIMESTAMP" })
  createdAt: Date;
}
