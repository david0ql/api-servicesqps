import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * Chat libre entre una cleaner y la oficina (sin servicio). Hay una sola
 * conversación por cleaner y la comparten todos los admins: si `senderId` es
 * la cleaner, escribió ella; si no, la oficina.
 */
@Index("office_chat_cleaner", ["cleanerId", "id"], {})
@Index("office_chat_news_reply", ["newsReplyId"], { unique: true })
@Entity("office_chat_messages", { schema: "services_dbqa" })
export class OfficeChatMessagesEntity {
  @PrimaryGeneratedColumn({ type: "bigint", name: "id", unsigned: true })
  id: string;

  @Column("bigint", { name: "cleaner_id", unsigned: true })
  cleanerId: string;

  @Column("bigint", { name: "sender_id", unsigned: true })
  senderId: string;

  @Column("text", { name: "message", nullable: true })
  message: string | null;

  /** De qué habla, si viene de una noticia (su título). */
  @Column("varchar", { name: "topic", length: 160, nullable: true })
  topic: string | null;

  @Column("varchar", { name: "attachment_path", length: 512, nullable: true })
  attachmentPath: string | null;

  @Column("varchar", { name: "attachment_type", length: 12, nullable: true })
  attachmentType: string | null;

  @Column("varchar", { name: "attachment_mime", length: 120, nullable: true })
  attachmentMime: string | null;

  /** Cuándo la leyó el otro lado. */
  @Column("datetime", { name: "read_at", nullable: true })
  readAt: Date | null;

  /** Respuesta a una noticia de la que se copió (para no copiarla dos veces). */
  @Column("bigint", { name: "news_reply_id", unsigned: true, nullable: true })
  newsReplyId: string | null;

  @Column("timestamp", { name: "created_at", default: () => "CURRENT_TIMESTAMP" })
  createdAt: Date;
}
