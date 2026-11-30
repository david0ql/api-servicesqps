import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Avance de un usuario en un video de capacitación (anti-salto: watchedSec). */
@Index('uq_user_training', ['userId', 'trainingKey'], { unique: true })
@Entity('user_training_progress')
export class UserTrainingProgressEntity {
  @PrimaryGeneratedColumn({ type: 'bigint', name: 'id', unsigned: true })
  id: string;

  @Column('bigint', { name: 'user_id', unsigned: true })
  userId: string;

  @Column('varchar', { name: 'training_key', length: 40 })
  trainingKey: string;

  /** Última posición reportada (para reanudar). */
  @Column('int', { name: 'last_position_sec', default: 0 })
  lastPositionSec: number;

  /** Mayor posición alcanzada de forma creíble (sin saltos). */
  @Column('int', { name: 'max_position_sec', default: 0 })
  maxPositionSec: number;

  /** Segundos vistos acumulados (solo avances creíbles según el reloj del servidor). */
  @Column('int', { name: 'watched_sec', default: 0 })
  watchedSec: number;

  @Column('int', { name: 'duration_sec', nullable: true })
  durationSec: number | null;

  @Column('datetime', { name: 'last_report_at', nullable: true })
  lastReportAt: Date | null;

  @Column('datetime', { name: 'completed_at', nullable: true })
  completedAt: Date | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime' })
  updatedAt: Date;
}
