import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Videos de capacitación (configurables por admin). */
@Entity('onboarding_training')
export class OnboardingTrainingEntity {
  /** app_usage | cleaning_tips */
  @PrimaryColumn('varchar', { name: 'key', length: 40 })
  key: string;

  @Column('varchar', { name: 'title_es', length: 150, default: '' })
  titleEs: string;

  @Column('varchar', { name: 'title_en', length: 150, default: '' })
  titleEn: string;

  @Column('varchar', { name: 'video_url_es', length: 500, default: '' })
  videoUrlEs: string;

  @Column('varchar', { name: 'video_url_en', length: 500, default: '' })
  videoUrlEn: string;

  /** Duración conocida (s). Si está, manda sobre la que reporta el cliente. */
  @Column('int', { name: 'duration_sec', nullable: true })
  durationSec: number | null;

  @Column('boolean', { name: 'required', default: true })
  required: boolean;

  @Column('int', { name: 'sort_order', default: 0 })
  order: number;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime' })
  updatedAt: Date;
}
