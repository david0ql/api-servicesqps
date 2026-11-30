import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { jsonTransformer } from './cleaner_applications.entity';

/** Código OTP por SMS (solo se guarda su HMAC). También sirve de contador de rate limit. */
@Index('idx_onb_otps_phone', ['phone', 'createdAt'])
@Index('idx_onb_otps_ip', ['ip', 'createdAt'])
@Entity('onboarding_otps')
export class OnboardingOtpsEntity {
  @PrimaryGeneratedColumn({ type: 'bigint', name: 'id', unsigned: true })
  id: string;

  @Column('varchar', { name: 'phone', length: 16 })
  phone: string;

  @Column('varchar', { name: 'code_hash', length: 64 })
  codeHash: string;

  /** start | resume */
  @Column('varchar', { name: 'purpose', length: 10 })
  purpose: string;

  /** Datos del formulario de inicio (nombre, email, idioma) hasta verificar. */
  @Column('longtext', { name: 'payload', nullable: true, transformer: jsonTransformer })
  payload: Record<string, any> | null;

  @Column('int', { name: 'attempts', default: 0 })
  attempts: number;

  @Column('varchar', { name: 'ip', length: 64, nullable: true })
  ip: string | null;

  @Column('datetime', { name: 'expires_at' })
  expiresAt: Date;

  @Column('datetime', { name: 'consumed_at', nullable: true })
  consumedAt: Date | null;

  @Column('datetime', { name: 'invalidated_at', nullable: true })
  invalidatedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;
}
