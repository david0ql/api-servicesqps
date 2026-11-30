import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { jsonTransformer } from './cleaner_applications.entity';

/** Bitácora: quién, qué, cuándo, IP. `detail` nunca lleva valores sensibles. */
@Index('idx_onb_audit_app', ['applicationId', 'createdAt'])
@Entity('onboarding_audit')
export class OnboardingAuditEntity {
  @PrimaryGeneratedColumn({ type: 'bigint', name: 'id', unsigned: true })
  id: string;

  @Column('bigint', { name: 'application_id', unsigned: true, nullable: true })
  applicationId: string | null;

  /** admin | applicant | user | system */
  @Column('varchar', { name: 'actor_type', length: 12 })
  actorType: string;

  @Column('bigint', { name: 'actor_user_id', unsigned: true, nullable: true })
  actorUserId: string | null;

  @Column('varchar', { name: 'action', length: 50 })
  action: string;

  @Column('longtext', { name: 'detail', nullable: true, transformer: jsonTransformer })
  detail: Record<string, any> | null;

  @Column('varchar', { name: 'ip', length: 64, nullable: true })
  ip: string | null;

  @Column('varchar', { name: 'user_agent', length: 255, nullable: true })
  userAgent: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;
}
