import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/** Archivo subido por un aspirante. El contenido vive cifrado en secure-storage/. */
@Index('idx_onb_files_app', ['applicationId'])
@Entity('onboarding_files')
export class OnboardingFilesEntity {
  /** uuid v4 (también es el nombre en disco, sin el nombre original). */
  @PrimaryColumn('varchar', { name: 'id', length: 36 })
  id: string;

  @Column('bigint', { name: 'application_id', unsigned: true })
  applicationId: string;

  @Column('varchar', { name: 'kind', length: 20 })
  kind: string;

  /** Mime real (tras re-codificar): image/jpeg o application/pdf. */
  @Column('varchar', { name: 'mime', length: 50 })
  mime: string;

  @Column('int', { name: 'size', unsigned: true })
  size: number;

  /** SHA-256 del contenido en claro (integridad). */
  @Column('varchar', { name: 'sha256', length: 64 })
  sha256: string;

  /** Ruta relativa dentro del directorio seguro. */
  @Column('varchar', { name: 'storage_path', length: 255 })
  storagePath: string;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;

  @Column('datetime', { name: 'deleted_at', nullable: true })
  deletedAt: Date | null;
}
