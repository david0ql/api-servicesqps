import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** JSON en longtext (MariaDB guarda JSON como longtext igualmente). */
export const jsonTransformer = {
  to: (value: unknown) => (value === null || value === undefined ? null : JSON.stringify(value)),
  from: (value: string | null) => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'object') return value;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  },
};

/**
 * Solicitud de auto-registro de un cleaner (onboarding).
 * - `steps`: { [stepKey]: { complete, data, updatedAt, completedAt } }; `data`
 *   NUNCA contiene valores sensibles (solo last4 / banderas).
 * - `sensitiveEnc`: JSON de SensitiveData cifrado con encryptField (AES-256-GCM).
 */
@Index('idx_cleaner_app_phone', ['phone'])
@Index('idx_cleaner_app_status', ['status'])
@Entity('cleaner_applications')
export class CleanerApplicationsEntity {
  @PrimaryGeneratedColumn({ type: 'bigint', name: 'id', unsigned: true })
  id: string;

  @Column('varchar', { name: 'status', length: 20, default: 'draft' })
  status: string;

  @Column('varchar', { name: 'language', length: 2, default: 'en' })
  language: string;

  @Column('varchar', { name: 'first_name', length: 60, nullable: true })
  firstName: string | null;

  @Column('varchar', { name: 'last_name', length: 60, nullable: true })
  lastName: string | null;

  @Column('varchar', { name: 'email', length: 75, nullable: true })
  email: string | null;

  /** E.164 (+1XXXXXXXXXX), verificado por OTP. */
  @Column('varchar', { name: 'phone', length: 16 })
  phone: string;

  @Column('longtext', { name: 'steps', nullable: true, transformer: jsonTransformer })
  steps: Record<string, any> | null;

  @Column('longtext', { name: 'sensitive_enc', nullable: true, select: false })
  sensitiveEnc: string | null;

  @Column('longtext', { name: 'change_requests', nullable: true, transformer: jsonTransformer })
  changeRequests: Array<{ step: string; note: string }> | null;

  @Column('varchar', { name: 'rejection_reason', length: 500, nullable: true })
  rejectionReason: string | null;

  @Column('varchar', { name: 'review_notes', length: 1000, nullable: true })
  reviewNotes: string | null;

  /** Usuario creado al aprobar. */
  @Column('bigint', { name: 'user_id', unsigned: true, nullable: true })
  userId: string | null;

  /** Teléfono de la cleaner, confirmado al aprobar: 'ios' | 'android'. */
  @Column('varchar', { name: 'device_platform', length: 10, nullable: true })
  devicePlatform: string | null;

  /** Solo Android: 'pending' (falta agregarla a Google Play) | 'added' (link enviado). */
  @Column('varchar', { name: 'android_access', length: 10, nullable: true })
  androidAccess: string | null;

  @Column('datetime', { name: 'android_added_at', nullable: true })
  androidAddedAt: Date | null;

  /** Link de Google Play que se le envió (sirve de sugerencia para la próxima). */
  @Column('varchar', { name: 'android_download_url', length: 300, nullable: true })
  androidDownloadUrl: string | null;

  @Column('bigint', { name: 'reviewer_user_id', unsigned: true, nullable: true })
  reviewerUserId: string | null;

  @Column('varchar', { name: 'start_ip', length: 64, nullable: true })
  startIp: string | null;

  @Column('varchar', { name: 'start_user_agent', length: 255, nullable: true })
  startUserAgent: string | null;

  @Column('varchar', { name: 'submit_ip', length: 64, nullable: true })
  submitIp: string | null;

  @Column('varchar', { name: 'submit_user_agent', length: 255, nullable: true })
  submitUserAgent: string | null;

  @Column('datetime', { name: 'submitted_at', nullable: true })
  submittedAt: Date | null;

  @Column('datetime', { name: 'review_started_at', nullable: true })
  reviewStartedAt: Date | null;

  @Column('datetime', { name: 'decided_at', nullable: true })
  decidedAt: Date | null;

  @Column('datetime', { name: 'withdrawn_at', nullable: true })
  withdrawnAt: Date | null;

  @Column('datetime', { name: 'purged_at', nullable: true })
  purgedAt: Date | null;

  @Column('datetime', { name: 'last_activity_at', nullable: true })
  lastActivityAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime' })
  updatedAt: Date;
}
