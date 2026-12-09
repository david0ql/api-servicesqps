import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CleanerApplicationsEntity } from '../../../entities/cleaner_applications.entity';
import { OnboardingTrainingEntity } from '../../../entities/onboarding_training.entity';
import { UserTrainingProgressEntity } from '../../../entities/user_training_progress.entity';
import { UsersEntity } from '../../../entities/users.entity';
import { PENDING_LEGAL_PROVIDER, USER_ONBOARDING_ACTIVE, USER_ONBOARDING_TRAINING_PENDING } from '../onboarding.constants';
import { PendingLegalProvider } from '../legal/legal-lookup';
import { TrainingConfigItemDto } from '../dto/admin.dto';
import { ProgressState, applyProgressReport, canComplete, effectiveDuration, emptyProgress } from './training-progress';

export const DEFAULT_TRAINING: Array<Partial<OnboardingTrainingEntity>> = [
  { key: 'app_usage', titleEs: 'Uso de la app', titleEn: 'How to use the app', videoUrlEs: '', videoUrlEn: '', required: true, order: 1 },
  { key: 'cleaning_tips', titleEs: 'Tips y recomendaciones de limpieza', titleEn: 'Cleaning tips and recommendations', videoUrlEs: '', videoUrlEn: '', required: true, order: 2 },
];

const toState = (p: UserTrainingProgressEntity | null): ProgressState =>
  p
    ? {
      lastPositionSec: p.lastPositionSec,
      maxPositionSec: p.maxPositionSec,
      watchedSec: p.watchedSec,
      durationSec: p.durationSec,
      lastReportAt: p.lastReportAt,
      completedAt: p.completedAt,
    }
    : emptyProgress();

@Injectable()
export class TrainingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TrainingService.name);

  constructor(
    @InjectRepository(OnboardingTrainingEntity)
    private readonly training: Repository<OnboardingTrainingEntity>,
    @InjectRepository(UserTrainingProgressEntity)
    private readonly progress: Repository<UserTrainingProgressEntity>,
    @InjectRepository(UsersEntity)
    private readonly users: Repository<UsersEntity>,
    @InjectRepository(CleanerApplicationsEntity)
    private readonly applications: Repository<CleanerApplicationsEntity>,
    private readonly moduleRef: ModuleRef,
  ) { }

  /** Seed idempotente de los 2 videos (URLs vacías: el admin las llena). */
  async onApplicationBootstrap() {
    try {
      for (const item of DEFAULT_TRAINING) {
        const exists = await this.training.findOne({ where: { key: item.key } });
        if (!exists) await this.training.insert(item);
      }
    } catch (error) {
      this.logger.error(`Seed de capacitación falló: ${error?.message}`);
    }
  }

  // ------------------------------------------------------------------ admin

  async getConfig() {
    const rows = await this.training.find({ order: { order: 'ASC', key: 'ASC' } });
    return rows.map((r) => ({
      key: r.key,
      title_es: r.titleEs,
      title_en: r.titleEn,
      videoUrl_es: r.videoUrlEs,
      videoUrl_en: r.videoUrlEn,
      required: !!r.required,
      order: r.order,
      durationSec: r.durationSec,
    }));
  }

  async putConfig(items: TrainingConfigItemDto[]) {
    const keys = new Set<string>();
    for (const item of items) {
      if (keys.has(item.key)) throw new BadRequestException(`Duplicated key ${item.key}`);
      keys.add(item.key);
    }
    for (const item of items) {
      await this.training.save({
        key: item.key,
        titleEs: item.title_es,
        titleEn: item.title_en,
        videoUrlEs: item.videoUrl_es ?? '',
        videoUrlEn: item.videoUrl_en ?? '',
        required: item.required,
        order: item.order,
        durationSec: item.durationSec ?? null,
      });
    }
    return this.getConfig();
  }

  // ------------------------------------------------------------------- user

  private async userLanguage(userId: string, requested?: string): Promise<'en' | 'es'> {
    if (requested === 'en' || requested === 'es') return requested;
    const app = await this.applications.findOne({ where: { userId }, select: ['id', 'language'], order: { id: 'DESC' } });
    return app?.language === 'en' ? 'en' : 'es';
  }

  private async pendingLegal(userId: string, language: string): Promise<unknown[]> {
    try {
      const provider = this.moduleRef.get<PendingLegalProvider>(PENDING_LEGAL_PROVIDER, { strict: false });
      return provider ? await provider.getPendingForUser(userId, language) : [];
    } catch {
      return []; // el módulo legal aún no registró el provider
    }
  }

  async getMeOnboarding(user: UsersEntity, requestedLang?: string) {
    const fresh = await this.users.findOne({ where: { id: user.id }, select: ['id', 'onboardingStatus'] });
    const onboardingStatus = fresh?.onboardingStatus ?? null;
    const language = await this.userLanguage(user.id, requestedLang);
    const pendingLegal = await this.pendingLegal(user.id, language);

    // Usuarios antiguos (null) y ya liberados no ven videos obligatorios.
    if (onboardingStatus === null || onboardingStatus === undefined) {
      return { pendingLegal, training: [], trainingComplete: true, onboardingStatus };
    }

    const [config, progress] = await Promise.all([
      this.training.find({ order: { order: 'ASC', key: 'ASC' } }),
      this.progress.find({ where: { userId: user.id } }),
    ]);
    const training = config.map((c) => {
      const p = progress.find((x) => x.trainingKey === c.key) ?? null;
      return {
        key: c.key,
        title: language === 'en' ? c.titleEn : c.titleEs,
        videoUrl: (language === 'en' ? c.videoUrlEn || c.videoUrlEs : c.videoUrlEs || c.videoUrlEn) || null,
        required: !!c.required,
        order: c.order,
        durationSec: effectiveDuration(toState(p), c.durationSec),
        completedAt: p?.completedAt ?? null,
        lastPositionSec: p?.lastPositionSec ?? 0,
        maxPositionSec: p?.maxPositionSec ?? 0,
      };
    });
    const trainingComplete = training.filter((t) => t.required).every((t) => !!t.completedAt);
    return { pendingLegal, training, trainingComplete, onboardingStatus };
  }

  /**
   * Biblioteca permanente de videos (perfil de la app): siempre disponible para
   * repasarlos, sin depender del estado del onboarding ni bloquear nada.
   */
  async getLibrary(user: UsersEntity, requestedLang?: string) {
    // Idioma por defecto: el que eligió en su solicitud (no el del teléfono); si no hay, español.
    const app = await this.applications.findOne({ where: { userId: user.id }, select: ['id', 'language'], order: { id: 'DESC' } });
    const defaultLanguage: 'es' | 'en' = app?.language === 'en' ? 'en' : 'es';
    const language: 'es' | 'en' = requestedLang === 'en' || requestedLang === 'es' ? requestedLang : defaultLanguage;
    const [config, progress] = await Promise.all([
      this.training.find({ order: { order: 'ASC', key: 'ASC' } }),
      this.progress.find({ where: { userId: user.id } }),
    ]);
    const videos = config
      .map((c) => ({
        key: c.key,
        title: language === 'en' ? c.titleEn : c.titleEs,
        videoUrl: (language === 'en' ? c.videoUrlEn || c.videoUrlEs : c.videoUrlEs || c.videoUrlEn) || null,
        titleEs: c.titleEs,
        titleEn: c.titleEn,
        videoUrlEs: c.videoUrlEs || c.videoUrlEn || null,
        videoUrlEn: c.videoUrlEn || c.videoUrlEs || null,
        durationSec: c.durationSec ?? null,
        completedAt: progress.find((x) => x.trainingKey === c.key)?.completedAt ?? null,
      }))
      .filter((v) => !!v.videoUrl);
    return { defaultLanguage, videos };
  }

  private async loadTraining(key: string) {
    const config = await this.training.findOne({ where: { key } });
    if (!config) throw new NotFoundException('Training not found');
    return config;
  }

  async reportProgress(user: UsersEntity, key: string, body: { positionSec: number; durationSec?: number }) {
    const config = await this.loadTraining(key);
    const existing = await this.progress.findOne({ where: { userId: user.id, trainingKey: key } });
    const next = applyProgressReport(toState(existing), body, new Date(), config.durationSec);
    const saved = await this.progress.save({
      ...(existing ?? {}),
      userId: user.id,
      trainingKey: key,
      lastPositionSec: next.lastPositionSec,
      maxPositionSec: next.maxPositionSec,
      watchedSec: next.watchedSec,
      durationSec: next.durationSec,
      lastReportAt: next.lastReportAt,
      completedAt: existing?.completedAt ?? null,
    } as UserTrainingProgressEntity);
    return {
      key,
      lastPositionSec: saved.lastPositionSec,
      maxPositionSec: saved.maxPositionSec,
      durationSec: effectiveDuration(next, config.durationSec),
      canComplete: canComplete(next, config.durationSec),
      completedAt: saved.completedAt,
    };
  }

  async complete(user: UsersEntity, key: string) {
    const config = await this.loadTraining(key);
    const existing = await this.progress.findOne({ where: { userId: user.id, trainingKey: key } });
    if (!existing?.completedAt) {
      if (!existing || !canComplete(toState(existing), config.durationSec)) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'TRAINING_NOT_WATCHED',
          message: 'The video must be watched (at least 95%) before finishing',
          watchedSec: existing?.watchedSec ?? 0,
          durationSec: effectiveDuration(toState(existing), config.durationSec),
        });
      }
      await this.progress.update({ id: existing.id }, { completedAt: new Date() });
    }
    const onboardingStatus = await this.activateIfDone(user.id);
    return { key, completed: true, onboardingStatus };
  }

  /** Si completó todos los videos obligatorios, pasa a onboarding_status='active'. */
  async activateIfDone(userId: string): Promise<string | null> {
    const user = await this.users.findOne({ where: { id: userId }, select: ['id', 'onboardingStatus'] });
    if (!user || user.onboardingStatus !== USER_ONBOARDING_TRAINING_PENDING) return user?.onboardingStatus ?? null;
    const required = await this.training.find({ where: { required: true } });
    const progress = await this.progress.find({ where: { userId } });
    const done = required.every((r) => progress.some((p) => p.trainingKey === r.key && p.completedAt));
    if (!done) return user.onboardingStatus;
    await this.users.update({ id: userId }, { onboardingStatus: USER_ONBOARDING_ACTIVE });
    return USER_ONBOARDING_ACTIVE;
  }
}
